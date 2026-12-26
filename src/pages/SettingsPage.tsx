import { useRef, useState } from 'react';
import {
  Bell,
  Camera,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  LogOut,
  RotateCcw,
  Send,
  Shield,
  Smartphone,
  Trash2,
  X,
} from 'lucide-react';
import { useLedger } from '../store/LedgerContext';
import { downloadTextFile, exportLedgerJSON, exportTransactionsCSV } from '../lib/backup';
import { getPushCapabilityStatus } from '../lib/pushNotifications';
import { COMMON_TIMEZONES } from '../lib/reminders';
import { formatDateShort } from '../lib/format';
import {
  deleteUserMedia,
  fileToDataUrl,
  uploadUserMedia,
  validateMediaFile,
} from '../lib/mediaStorage';
import { SecurityModal } from '../components/modals/SecurityModal';
import { SyncRecoveryPanel } from '../components/settings/SyncRecoveryPanel';
import { getConfiguredMarketDataMode, getMarketDataProvider } from '../features/investments/services/marketProvider';
import type { AppRoute, CurrencyCode, Profile, ThemeMode } from '../types/ledger';
import { Modal } from '../components/ui/Modal';
import { supabase } from '../lib/supabase';
import { clearUserLocalData } from '../lib/syncEngine';

export function SettingsPage() {
  const {
    data,
    sessionMode,
    updateProfile,
    setRoute,
    importBackupJSON,
    resetDemoData,
    signOut,
    enablePushOnDevice,
    disablePushOnDevice,
    removePushSubscription,
    createTelegramLinkToken,
    testTelegramConnection,
    disconnectTelegram,
    updateTelegramPreferences,
    updateInvestmentTrackingSettings,
    showToast,
  } = useLedger();
  const invTracking = data.investmentTracking ?? {
    mutualFundsEnabled: true,
    nseEnabled: false,
    bseEnabled: false,
  };
  const marketMode = getConfiguredMarketDataMode();
  const marketProvider = getMarketDataProvider();
  const [securityOpen, setSecurityOpen] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<{ file: File; previewUrl: string } | null>(null);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const [avatarError, setAvatarError] = useState<string | null>(null);
  const [deleteAccountOpen, setDeleteAccountOpen] = useState(false);
  const [deleteAccountText, setDeleteAccountText] = useState('');
  const [deleteAccountBusy, setDeleteAccountBusy] = useState(false);
  const [deleteAccountError, setDeleteAccountError] = useState<string | null>(null);
  const [tgBusy, setTgBusy] = useState(false);
  const [tgError, setTgError] = useState<string | null>(null);
  const [tgLinkInfo, setTgLinkInfo] = useState<{
    command: string;
    deepLink?: string;
    expiresAt: string;
  } | null>(null);
  const pushStatus = getPushCapabilityStatus();
  const botUsername = (import.meta.env.VITE_TELEGRAM_BOT_USERNAME as string | undefined) || '';
  const tgConn = data.telegramConnection;
  const tgPrefs = data.telegramPreferences ?? {
    receiptEnabled: true,
    dailyReportEnabled: true,
    monthlyReportEnabled: true,
    budgetAlertsEnabled: true,
    transactionEditingEnabled: true,
  };

  const handleConnectTelegram = async () => {
    setTgBusy(true);
    setTgError(null);
    const res = await createTelegramLinkToken();
    setTgBusy(false);
    if (res.error) {
      setTgError(res.error);
      return;
    }
    if (res.command && res.expiresAt) {
      setTgLinkInfo({
        command: res.command,
        deepLink: res.deepLink,
        expiresAt: res.expiresAt,
      });
    }
  };

  const handleDisconnectTelegram = async () => {
    setTgBusy(true);
    setTgError(null);
    const res = await disconnectTelegram();
    setTgBusy(false);
    if (res.error) setTgError(res.error);
    setTgLinkInfo(null);
  };

  const handleTestTelegram = async () => {
    setTgBusy(true);
    setTgError(null);
    const res = await testTelegramConnection();
    setTgBusy(false);
    if (res.error) setTgError(res.error);
  };

  const handleSelectAvatar = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const err = validateMediaFile(file);
    if (err) {
      setAvatarError(err);
      return;
    }
    try {
      const previewUrl = await fileToDataUrl(file);
      setAvatarError(null);
      setAvatarPreview({ file, previewUrl });
    } catch {
      setAvatarError('Could not read the selected image.');
    }
  };

  const handleSaveAvatar = async () => {
    if (!avatarPreview || avatarBusy) return;
    setAvatarBusy(true);
    setAvatarError(null);
    const oldUrl = data.profile.avatarUrl;
    const res = await uploadUserMedia({
      userId: data.profile.id,
      folder: 'avatars',
      entityId: data.profile.id,
      file: avatarPreview.file,
    });
    setAvatarBusy(false);
    if (res.error || !res.url) {
      setAvatarError(res.error || 'Could not upload profile picture.');
      return;
    }
    updateProfile({ avatarUrl: res.url });
    if (oldUrl && oldUrl !== res.url) void deleteUserMedia(oldUrl);
    setAvatarPreview(null);
    showToast('Profile picture updated', 'success');
  };

  const handleRemoveAvatar = async () => {
    if (avatarBusy) return;
    const oldUrl = data.profile.avatarUrl;
    setAvatarPreview(null);
    setAvatarError(null);
    updateProfile({ avatarUrl: null });
    if (oldUrl) void deleteUserMedia(oldUrl);
    showToast('Profile picture removed', 'info');
  };

  const handleDeleteAccount = async () => {
    if (deleteAccountBusy || deleteAccountText !== 'DELETE' || sessionMode !== 'supabase' || !supabase) return;
    setDeleteAccountBusy(true);
    setDeleteAccountError(null);
    const { data: result, error } = await supabase.functions.invoke('delete-account', { body: {} });
    if (error || result?.deleted !== true) {
      setDeleteAccountError(error?.message ?? result?.error ?? 'Account deletion could not be confirmed.');
      setDeleteAccountBusy(false);
      return;
    }

    let localCleanupFailed = false;
    try {
      clearUserLocalData(data.profile.id);
    } catch {
      localCleanupFailed = true;
    }
    setDeleteAccountOpen(false);
    setDeleteAccountBusy(false);
    await signOut();
    if (localCleanupFailed) showToast('Account deleted. Clear this browser’s site data to remove its remaining local cache.', 'error');
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    importBackupJSON(text);
    e.target.value = '';
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
      {/* Left Column */}
      <div className="lg:col-span-6 space-y-5">
        <SyncRecoveryPanel />
        <section className="ledger-card p-5 space-y-4">
          <input
            ref={avatarInputRef}
            type="file"
            accept="image/jpeg,image/jpg,image/png,image/webp"
            className="hidden"
            aria-label="Upload profile picture"
            onChange={(e) => void handleSelectAvatar(e)}
          />
          <div className="flex items-center gap-3.5 pb-3 border-b" style={{ borderColor: 'var(--edge)' }}>
            <div
              className="w-14 h-14 rounded-full flex items-center justify-center text-white font-semibold overflow-hidden shrink-0"
              style={{ background: 'var(--accent-solid)' }}
            >
              {avatarPreview?.previewUrl || data.profile.avatarUrl ? (
                <img
                  src={avatarPreview?.previewUrl ?? data.profile.avatarUrl ?? undefined}
                  alt={data.profile.fullName}
                  className="w-full h-full object-cover"
                />
              ) : (
                data.profile.fullName.charAt(0).toUpperCase()
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[15px] font-semibold truncate">{data.profile.fullName}</div>
              <div className="text-[12.5px] truncate" style={{ color: 'var(--muted)' }}>
                {data.profile.accountLabel} · {data.profile.email}
              </div>
              <div className="mt-2 flex items-center gap-2 flex-wrap">
                <span
                  className="text-[11px] px-2 py-0.5 rounded-full font-medium"
                  style={{
                    background:
                      data.profile.authProvider === 'google'
                        ? 'var(--pos-soft)'
                        : 'var(--field)',
                    color:
                      data.profile.authProvider === 'google'
                        ? 'var(--pos)'
                        : 'var(--muted)',
                  }}
                >
                  {data.profile.authProvider === 'google'
                    ? 'Google account connected'
                    : sessionMode === 'supabase'
                      ? 'Email account (cloud sync)'
                      : 'Local / Demo workspace'}
                </span>
                <button
                  type="button"
                  disabled={avatarBusy}
                  onClick={() => avatarInputRef.current?.click()}
                  className="ledger-btn-secondary min-h-[30px] text-[11.5px] px-2.5 gap-1"
                >
                  <Camera size={12} />
                  <span>{data.profile.avatarUrl ? 'Change photo' : 'Upload photo'}</span>
                </button>
                {data.profile.avatarUrl && !avatarPreview && (
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={() => void handleRemoveAvatar()}
                    className="ledger-btn-secondary min-h-[30px] text-[11.5px] px-2.5 gap-1"
                    style={{ color: 'var(--neg)' }}
                  >
                    <X size={12} /> Remove
                  </button>
                )}
              </div>
              {avatarPreview && (
                <div className="mt-2 flex items-center gap-2">
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={() => void handleSaveAvatar()}
                    className="ledger-btn-primary min-h-[30px] text-[12px] px-3 gap-1.5"
                  >
                    {avatarBusy && <Loader2 size={12} className="animate-spin" />}
                    <span>{avatarBusy ? 'Saving...' : 'Save photo'}</span>
                  </button>
                  <button
                    type="button"
                    disabled={avatarBusy}
                    onClick={() => setAvatarPreview(null)}
                    className="ledger-btn-secondary min-h-[30px] text-[12px] px-3"
                  >
                    Cancel
                  </button>
                </div>
              )}
              {avatarError && (
                <p role="alert" className="text-[12px] mt-1.5" style={{ color: 'var(--neg)' }}>
                  {avatarError}
                </p>
              )}
            </div>
          </div>

          <button
            type="button"
            onClick={() => setRoute('design-system')}
            className="w-full justify-between py-2 text-[14px]"
            style={{ color: 'var(--text)' }}
          >
            <span>Design system</span>
            <ChevronRight size={16} style={{ color: 'var(--muted)' }} />
          </button>

          <button
            type="button"
            onClick={signOut}
            className="w-full justify-between py-2 text-[14px]"
            style={{ color: 'var(--neg)' }}
          >
            <span className="inline-flex items-center gap-2">
              <LogOut size={15} /> Sign out / Switch account
            </span>
            <ChevronRight size={16} />
          </button>
        </section>

        <section className="ledger-card p-5 space-y-3.5">
          <h2>Notifications &amp; Reminders</h2>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={data.profile.remindersEnabled}
              onChange={(e) => updateProfile({ remindersEnabled: e.target.checked })}
              className="w-4 h-4 accent-[#6447dc]"
            />
            <span className="text-[14px]">Enable scheduled reminders</span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={data.profile.budgetWarnings}
              onChange={(e) => updateProfile({ budgetWarnings: e.target.checked })}
              className="w-4 h-4 accent-[#6447dc]"
            />
            <span className="text-[14px]">Budget warnings</span>
          </label>
          <label className="flex items-center gap-3 cursor-pointer">
            <input
              type="checkbox"
              checked={data.profile.billReminders}
              onChange={(e) => updateProfile({ billReminders: e.target.checked })}
              className="w-4 h-4 accent-[#6447dc]"
            />
            <span className="text-[14px]">Bill reminders</span>
          </label>

          <div className="flex items-center justify-between gap-4 pt-1">
            <span className="text-[14px]">Notification sound</span>
            <select
              aria-label="Notification sound"
              value={data.profile.reminderSound}
              onChange={(e) =>
                updateProfile({ reminderSound: e.target.value as Profile['reminderSound'] })
              }
              className="ledger-field w-[180px]"
            >
              <option value="default">Default</option>
              <option value="chime">Chime</option>
              <option value="silent">Silent</option>
            </select>
          </div>

          <div className="pt-2 border-t space-y-2.5" style={{ borderColor: 'var(--edge)' }}>
            <div className="flex items-center justify-between gap-2">
              <div className="text-[13px] font-medium inline-flex items-center gap-2">
                <Bell size={15} style={{ color: 'var(--accent)' }} />
                <span>Push permission:</span>
              </div>
              <span className="text-[12px] capitalize" style={{ color: 'var(--muted)' }}>
                {pushStatus.replace('_', ' ')}
              </span>
            </div>

            {data.profile.pushNotificationsEnabled ? (
              <button
                type="button"
                onClick={() => void disablePushOnDevice()}
                className="ledger-btn-secondary w-full text-[13px]"
              >
                Disable push on this device
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void enablePushOnDevice()}
                className="ledger-btn-secondary w-full text-[13px]"
              >
                Enable push notifications on this device
              </button>
            )}

            {data.pushSubscriptions.length > 0 && (
              <div className="space-y-2 pt-1">
                <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                  Registered devices ({data.pushSubscriptions.length})
                </div>
                {data.pushSubscriptions.map((sub) => (
                  <div
                    key={sub.id}
                    className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl text-[12.5px]"
                    style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
                  >
                    <span className="inline-flex items-center gap-2 truncate">
                      <Smartphone size={14} style={{ color: 'var(--accent)' }} />
                      <span className="truncate">{sub.deviceLabel}</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => removePushSubscription(sub.id)}
                      aria-label={`Remove ${sub.deviceLabel}`}
                      className="w-7 h-7 min-h-0 rounded-lg"
                      style={{ color: 'var(--neg)' }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <button
              type="button"
              onClick={() => setRoute('reminders')}
              className="w-full justify-between py-2 text-[13.5px]"
              style={{ color: 'var(--accent)' }}
            >
              <span>Manage reminders &amp; history</span>
              <ChevronRight size={15} />
            </button>
          </div>
        </section>

        {/* Telegram Assistant */}
        <section className="ledger-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <Send size={17} style={{ color: 'var(--accent)' }} />
              <h2>Telegram Assistant</h2>
            </div>
            <span
              className="text-[11.5px] px-2.5 py-0.5 rounded-full font-medium"
              style={{
                background: tgConn?.isActive ? 'var(--pos-soft)' : 'var(--field)',
                color: tgConn?.isActive ? 'var(--pos)' : 'var(--muted)',
              }}
            >
              {tgConn?.isActive ? 'Connected' : 'Not connected'}
            </span>
          </div>

          {tgConn?.isActive ? (
            <div
              className="p-3.5 rounded-xl space-y-1 text-[13px]"
              style={{ background: 'var(--field)', border: '1px solid var(--edge)' }}
            >
              <div className="font-medium">
                {tgConn.telegramUsername
                  ? `@${tgConn.telegramUsername}`
                  : tgConn.telegramFirstName || `Telegram ID ${tgConn.telegramUserId}`}
              </div>
              <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                Connected {formatDateShort(tgConn.connectedAt)}
                {tgConn.lastInteractionAt
                  ? ` · Last interaction ${formatDateShort(tgConn.lastInteractionAt)}`
                  : ''}
              </div>
            </div>
          ) : (
            <p className="text-[12.5px]" style={{ color: 'var(--muted)' }}>
              Link your Telegram account to scan receipt photos with AI, get daily/monthly reports, and manage expenses from chat.
            </p>
          )}

          {tgLinkInfo && !tgConn?.isActive && (
            <div
              className="p-3.5 rounded-xl space-y-2.5 text-[12.5px]"
              style={{ background: 'var(--accent-soft)', border: '1px solid rgba(167,145,255,0.3)' }}
            >
              <div className="font-medium">Single-use linking code (expires in 10 minutes)</div>
              <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg font-mono text-[12px]" style={{ background: 'var(--field)' }}>
                <span className="truncate">{tgLinkInfo.command}</span>
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(tgLinkInfo.command);
                    showToast('Linking command copied', 'info');
                  }}
                  aria-label="Copy linking command"
                  className="w-7 h-7 min-h-0 rounded-md shrink-0"
                >
                  <Copy size={13} />
                </button>
              </div>
              {tgLinkInfo.deepLink && (
                <a
                  href={tgLinkInfo.deepLink}
                  target="_blank"
                  rel="noreferrer"
                  className="ledger-btn-primary w-full text-[13px] min-h-[40px] inline-flex items-center justify-center gap-2"
                >
                  <ExternalLink size={14} /> Open in Telegram
                </a>
              )}
            </div>
          )}

          {tgError && (
            <p className="text-[12.5px]" style={{ color: 'var(--neg)' }}>
              {tgError}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            {!tgConn?.isActive ? (
              <button
                type="button"
                disabled={tgBusy}
                onClick={() => void handleConnectTelegram()}
                className="ledger-btn-primary w-full"
              >
                {tgBusy ? 'Generating…' : 'Connect Telegram'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={tgBusy}
                  onClick={() => void handleTestTelegram()}
                  className="ledger-btn-secondary w-full"
                >
                  Test connection
                </button>
                <button
                  type="button"
                  disabled={tgBusy}
                  onClick={() => void handleDisconnectTelegram()}
                  className="ledger-btn-secondary w-full"
                  style={{ color: 'var(--neg)' }}
                >
                  Disconnect Telegram
                </button>
              </>
            )}

            {botUsername && !botUsername.includes('your_expensa_bot') && (
              <a
                href={`https://t.me/${botUsername}`}
                target="_blank"
                rel="noreferrer"
                className="ledger-btn-secondary w-full min-h-[44px] inline-flex items-center justify-center gap-2"
              >
                <ExternalLink size={14} /> Open Telegram Bot
              </a>
            )}
          </div>

          <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: 'var(--edge)' }}>
            <div className="text-[12px] font-medium" style={{ color: 'var(--muted)' }}>
              Assistant features
            </div>
            {(
              [
                { key: 'receiptEnabled', label: 'Receipt AI analysis' },
                { key: 'dailyReportEnabled', label: 'Daily reports' },
                { key: 'monthlyReportEnabled', label: 'Monthly reports' },
                { key: 'budgetAlertsEnabled', label: 'Budget alerts' },
                { key: 'transactionEditingEnabled', label: 'Transaction editing through Telegram' },
              ] as const
            ).map((item) => (
              <label key={item.key} className="flex items-center gap-3 cursor-pointer">
                <input
                  type="checkbox"
                  checked={tgPrefs[item.key]}
                  onChange={(e) => updateTelegramPreferences({ [item.key]: e.target.checked })}
                  className="w-4 h-4 accent-[#6447dc]"
                />
                <span className="text-[13.5px]">{item.label}</span>
              </label>
            ))}

            <div className="pt-2 border-t space-y-1.5" style={{ borderColor: 'var(--edge)' }}>
              <label className="flex items-center justify-between gap-3 cursor-pointer">
                <span className="text-[13.5px] font-medium">Transaction Confirmation</span>
                <input
                  type="checkbox"
                  aria-label="Transaction Confirmation"
                  checked={tgPrefs.transactionConfirmationEnabled ?? true}
                  onChange={(e) =>
                    updateTelegramPreferences({ transactionConfirmationEnabled: e.target.checked })
                  }
                  className="w-4 h-4 accent-[#6447dc]"
                />
              </label>
              <p className="text-[12px]" style={{ color: 'var(--muted)' }}>
                {(tgPrefs.transactionConfirmationEnabled ?? true)
                  ? 'Ask for confirmation before saving Telegram transactions.'
                  : 'Save Telegram transactions immediately with a 30-second Undo option.'}
              </p>
            </div>
          </div>
        </section>

        <section className="ledger-card p-5">
          <h2 className="mb-3">Management</h2>
          <div className="divide-y" style={{ borderColor: 'var(--edge)' }}>
            {(
              [
                { label: 'Wallets', route: 'wallets' },
                { label: 'Budgets', route: 'budgets' },
                { label: 'Goals', route: 'goals' },
                { label: 'Loans & debts', route: 'loans' },
                { label: 'Categories', route: 'categories' },
              ] as { label: string; route: AppRoute }[]
            ).map((item) => (
              <button
                key={item.route}
                type="button"
                onClick={() => setRoute(item.route)}
                className="w-full justify-between py-3 text-[14px]"
                style={{ color: 'var(--text)' }}
              >
                <span>{item.label}</span>
                <ChevronRight size={16} style={{ color: 'var(--muted)' }} />
              </button>
            ))}
          </div>
        </section>
      </div>

      {/* Right Column */}
      <div className="lg:col-span-6 space-y-5">
        <section className="ledger-card p-5 space-y-4">
          <h2>Preferences</h2>

          <div className="flex items-center justify-between gap-4">
            <span className="text-[14px]">Appearance</span>
            <select
              aria-label="Appearance"
              value={data.profile.appearance}
              onChange={(e) => updateProfile({ appearance: e.target.value as ThemeMode })}
              className="ledger-field w-[180px]"
            >
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-[14px]">Currency</span>
            <select
              aria-label="Currency"
              value={data.profile.currency}
              onChange={(e) => updateProfile({ currency: e.target.value as CurrencyCode })}
              className="ledger-field w-[180px]"
            >
              <option value="INR">INR (₹)</option>
              <option value="USD">USD ($)</option>
              <option value="EUR">EUR (€)</option>
              <option value="GBP">GBP (£)</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-[14px]">First day of week</span>
            <select
              aria-label="First day of week"
              value={data.profile.firstDayOfWeek}
              onChange={(e) =>
                updateProfile({ firstDayOfWeek: e.target.value as 'sunday' | 'monday' })
              }
              className="ledger-field w-[180px]"
            >
              <option value="sunday">Sunday</option>
              <option value="monday">Monday</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-[14px]">Startup screen</span>
            <select
              aria-label="Startup screen"
              value={data.profile.startupScreen}
              onChange={(e) => updateProfile({ startupScreen: e.target.value as AppRoute })}
              className="ledger-field w-[180px]"
            >
              <option value="overview">Overview</option>
              <option value="transactions">Transactions</option>
              <option value="statistics">Statistics</option>
              <option value="wallets">Wallets</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-[14px]">Language</span>
            <select
              aria-label="Language"
              value={data.profile.language}
              onChange={(e) => updateProfile({ language: e.target.value })}
              className="ledger-field w-[180px]"
            >
              <option value="English">English</option>
              <option value="Hindi">Hindi</option>
            </select>
          </div>

          <div className="flex items-center justify-between gap-4">
            <span className="text-[14px]">Timezone</span>
            <select
              aria-label="Timezone"
              value={data.profile.timezone || 'Asia/Kolkata'}
              onChange={(e) => updateProfile({ timezone: e.target.value })}
              className="ledger-field w-[180px]"
            >
              {COMMON_TIMEZONES.map((tz) => (
                <option key={tz} value={tz}>
                  {tz}
                </option>
              ))}
            </select>
          </div>
        </section>

        <section className="ledger-card p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2>Investments · Market tracking</h2>
              <p className="text-[12px]" style={{ color: 'var(--muted)' }}>
                Independent ON/OFF controls for AMFI mutual funds and NSE/BSE equities.
              </p>
            </div>
            <span
              className="text-[11px] font-medium px-2.5 py-1 rounded-full shrink-0"
              style={{
                background: marketProvider.isConfigured ? 'var(--pos-soft)' : 'var(--field)',
                color: marketProvider.isConfigured ? 'var(--pos)' : 'var(--muted)',
              }}
            >
              {marketMode === 'delayed'
                ? '15-minute delayed'
                : marketMode === 'live'
                  ? 'Live'
                  : marketMode === 'eod'
                    ? 'End of day'
                    : 'Not configured'}
            </span>
          </div>

          <label className="flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <div className="text-[14px] font-medium">Mutual Fund Tracking</div>
              <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                Data source: Official AMFI NAV (works independently of stock exchanges)
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="Mutual Fund Tracking"
              checked={invTracking.mutualFundsEnabled}
              onChange={(e) =>
                updateInvestmentTrackingSettings({ mutualFundsEnabled: e.target.checked })
              }
              className="w-4 h-4 mt-1 accent-[#6447dc]"
            />
          </label>

          <label className="flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <div className="text-[14px] font-medium">NSE Stock Tracking</div>
              <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                Data source: TrueData (only when authorized and configured)
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="NSE Stock Tracking"
              checked={invTracking.nseEnabled}
              onChange={(e) =>
                updateInvestmentTrackingSettings({ nseEnabled: e.target.checked })
              }
              className="w-4 h-4 mt-1 accent-[#6447dc]"
            />
          </label>

          <label className="flex items-start justify-between gap-3 cursor-pointer">
            <div>
              <div className="text-[14px] font-medium">BSE Stock Tracking</div>
              <div className="text-[12px]" style={{ color: 'var(--muted)' }}>
                Data source: TrueData (only when authorized and configured)
              </div>
            </div>
            <input
              type="checkbox"
              aria-label="BSE Stock Tracking"
              checked={invTracking.bseEnabled}
              onChange={(e) =>
                updateInvestmentTrackingSettings({ bseEnabled: e.target.checked })
              }
              className="w-4 h-4 mt-1 accent-[#6447dc]"
            />
          </label>

          {(invTracking.nseEnabled || invTracking.bseEnabled) && !marketProvider.isConfigured && (
            <div
              className="rounded-xl p-3 text-[12px]"
              style={{
                background: 'var(--warn-soft)',
                color: 'var(--warn)',
              }}
            >
              Market data provider is not configured or licensed. Live/delayed NSE/BSE quotes will remain unavailable until TrueData API access and licensing are enabled on the backend.
            </div>
          )}
        </section>

        <section className="ledger-card p-5 space-y-3">
          <h2>Data &amp; privacy</h2>

          <button
            type="button"
            onClick={() => {
              downloadTextFile('ledger-backup.json', exportLedgerJSON(data), 'application/json');
              showToast('JSON backup exported', 'success');
            }}
            className="w-full justify-between py-2 text-[14px]"
            style={{ color: 'var(--text)' }}
          >
            <span className="inline-flex items-center gap-2">
              <Download size={15} /> Export backup (JSON)
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              downloadTextFile('ledger-transactions.csv', exportTransactionsCSV(data), 'text/csv');
              showToast('Transactions CSV exported', 'success');
            }}
            className="w-full justify-between py-2 text-[14px]"
            style={{ color: 'var(--text)' }}
          >
            <span className="inline-flex items-center gap-2">
              <Download size={15} /> Export transactions (CSV)
            </span>
          </button>

          <div>
            <label className="block text-[12.5px] mb-1.5" style={{ color: 'var(--muted)' }}>
              Import backup (JSON)
            </label>
            <input
              type="file"
              accept=".json,application/json"
              onChange={handleImportFile}
              className="ledger-field py-2.5 text-[13px]"
            />
          </div>

          <button
            type="button"
            onClick={() => setSecurityOpen(true)}
            className="w-full justify-between py-2 text-[14px]"
            style={{ color: 'var(--text)' }}
          >
            <span className="inline-flex items-center gap-2">
              <Shield size={15} /> Security
            </span>
            <ChevronRight size={16} style={{ color: 'var(--muted)' }} />
          </button>

          <button
            type="button"
            onClick={resetDemoData}
            className="w-full justify-between py-2 text-[14px]"
            style={{ color: 'var(--muted)' }}
          >
            <span className="inline-flex items-center gap-2">
              <RotateCcw size={15} /> Reset demo data
            </span>
          </button>

          {sessionMode === 'supabase' && (
            <button
              type="button"
              onClick={() => {
                setDeleteAccountText('');
                setDeleteAccountError(null);
                setDeleteAccountOpen(true);
              }}
              className="w-full justify-between py-2 text-[14px]"
              style={{ color: 'var(--neg)' }}
            >
              <span className="inline-flex items-center gap-2"><Trash2 size={15} /> Delete account and cloud data</span>
              <ChevronRight size={16} />
            </button>
          )}

          <div className="pt-2 border-t text-[12px]" style={{ borderColor: 'var(--edge)', color: 'var(--muted)' }}>
            LEDGER v1.0.0 · Personal Finance Management
          </div>
        </section>
      </div>

      <SecurityModal open={securityOpen} onClose={() => setSecurityOpen(false)} />
      <Modal
        open={deleteAccountOpen}
        onClose={() => { if (!deleteAccountBusy) setDeleteAccountOpen(false); }}
        title="Delete your Expensa account?"
        subtitle="This permanently deletes your cloud account and associated financial records. Export anything you need first."
      >
        <div className="space-y-4">
          <p className="text-[13px]" style={{ color: 'var(--muted)' }}>
            Pending offline changes and this device’s cached account data will also be removed. This action cannot be undone.
          </p>
          <label className="block text-[13px]">
            Type DELETE to confirm
            <input
              autoComplete="off"
              value={deleteAccountText}
              onChange={(event) => setDeleteAccountText(event.target.value)}
              className="ledger-field mt-2"
              disabled={deleteAccountBusy}
            />
          </label>
          {deleteAccountError && <p role="alert" className="text-[13px]" style={{ color: 'var(--neg)' }}>{deleteAccountError}</p>}
          <div className="flex justify-end gap-2">
            <button type="button" className="ledger-btn-secondary" disabled={deleteAccountBusy} onClick={() => setDeleteAccountOpen(false)}>Cancel</button>
            <button
              type="button"
              className="ledger-btn-primary"
              style={{ background: 'var(--neg)' }}
              disabled={deleteAccountBusy || deleteAccountText !== 'DELETE'}
              onClick={() => void handleDeleteAccount()}
            >
              {deleteAccountBusy && <Loader2 size={14} className="animate-spin" />}
              {deleteAccountBusy ? 'Deleting…' : 'Delete account'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
