// Supabase Edge Function: process-reminders
// Invoked on a schedule (pg_cron / Supabase Cron) to process due reminders,
// prevent duplicate deliveries via reminder_delivery_logs, create in-app notifications,
// dispatch Web Push notifications, and compute next_trigger_at for recurring reminders.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.4';
import webpush from 'npm:web-push@3.6.7';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

function computeNextDate(isoDate: string, repeat: string): string | null {
  if (repeat === 'none') return null;
  const d = new Date(isoDate);
  if (Number.isNaN(d.getTime())) return null;
  if (repeat === 'daily') d.setUTCDate(d.getUTCDate() + 1);
  else if (repeat === 'weekly') d.setUTCDate(d.getUTCDate() + 7);
  else if (repeat === 'monthly') d.setUTCMonth(d.getUTCMonth() + 1);
  else if (repeat === 'yearly') d.setUTCFullYear(d.getUTCFullYear() + 1);
  return d.toISOString();
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const vapidPublic = Deno.env.get('VAPID_PUBLIC_KEY') ?? '';
    const vapidPrivate = Deno.env.get('VAPID_PRIVATE_KEY') ?? '';
    const vapidSubject = Deno.env.get('VAPID_SUBJECT') || 'mailto:notifications@expensa.app';

    if (vapidPublic && vapidPrivate) {
      webpush.setVapidDetails(vapidSubject, vapidPublic, vapidPrivate);
    }

    const supabase = createClient(supabaseUrl, serviceKey);
    const nowIso = new Date().toISOString();

    const { data: dueReminders, error } = await supabase
      .from('user_reminders')
      .select('*')
      .eq('is_active', true)
      .in('status', ['pending', 'snoozed', 'overdue'])
      .lte('next_trigger_at', nowIso)
      .limit(200);

    if (error) throw error;

    // Load notification preferences before processing any due item. If this read fails,
    // abort the run rather than sending reminders against unknown user preferences.
    const dueUserIds = [...new Set((dueReminders ?? []).map((reminder) => reminder.user_id))];
    const { data: profiles, error: profileError } = dueUserIds.length
      ? await supabase
          .from('profiles')
          .select('id, reminders_enabled, bill_reminders')
          .in('id', dueUserIds)
      : { data: [], error: null };
    if (profileError) throw profileError;

    const preferencesByUser = new Map(
      (profiles ?? []).map((profile) => [
        profile.id as string,
        {
          remindersEnabled: profile.reminders_enabled !== false,
          billReminders: profile.bill_reminders !== false,
        },
      ]),
    );
    const billReminderCategories = new Set([
      'electricity_bill',
      'water_bill',
      'credit_card_payment',
      'emi',
      'subscription_renewal',
    ]);

    let processed = 0;
    let pushSent = 0;

    for (const r of dueReminders ?? []) {
      const preferences = preferencesByUser.get(r.user_id as string);
      // Missing profile/preferences are treated conservatively: no delivery.
      if (!preferences || !preferences.remindersEnabled) continue;
      if (billReminderCategories.has(r.category) && !preferences.billReminders) continue;

      const scheduledFor = r.next_trigger_at ?? nowIso;

      // 1. In-app notification with deduplication via unique constraint
      if (r.notify_in_app) {
        const { error: logErr } = await supabase.from('reminder_delivery_logs').insert({
          user_id: r.user_id,
          reminder_id: r.id,
          scheduled_for: scheduledFor,
          channel: 'in_app',
          status: 'sent',
        });

        if (!logErr) {
          await supabase.from('notifications').insert({
            user_id: r.user_id,
            title: r.title,
            body: r.description || `Reminder due (${r.due_date})`,
            kind: 'bill',
            action_route: 'reminders',
          });
        }
      }

      // 2. Web Push notification if VAPID configured & enabled
      if (r.notify_push && vapidPublic && vapidPrivate) {
        const { error: pushLogErr } = await supabase.from('reminder_delivery_logs').insert({
          user_id: r.user_id,
          reminder_id: r.id,
          scheduled_for: scheduledFor,
          channel: 'push',
          status: 'sent',
        });

        if (!pushLogErr) {
          const { data: subs } = await supabase
            .from('push_subscriptions')
            .select('*')
            .eq('user_id', r.user_id)
            .eq('is_active', true);

          for (const sub of subs ?? []) {
            try {
              await webpush.sendNotification(
                { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
                JSON.stringify({
                  title: r.title,
                  body: r.description || `Due on ${r.due_date}`,
                  actionRoute: 'reminders',
                  reminderId: r.id,
                  icon: '/brand/expensa-logo.webp',
                }),
              );
              pushSent += 1;
            } catch (err: unknown) {
              const code = (err as { statusCode?: number })?.statusCode;
              if (code === 404 || code === 410) {
                await supabase
                  .from('push_subscriptions')
                  .update({ is_active: false })
                  .eq('id', sub.id);
              }
            }
          }
        }
      }

      // 3. Advance recurring schedule or mark overdue/notified
      const nextTrigger = computeNextDate(scheduledFor, r.repeat_frequency);
      await supabase
        .from('user_reminders')
        .update({
          last_notified_at: nowIso,
          next_trigger_at: nextTrigger,
          status: r.repeat_frequency === 'none' ? 'overdue' : 'pending',
          snoozed_until: null,
        })
        .eq('id', r.id);

      processed += 1;
    }

    return new Response(JSON.stringify({ processed, pushSent, timestamp: nowIso }), {
      status: 200,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err instanceof Error ? err.message : 'Processing failed' }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
