import { corsHeaders, createAdminClient } from '../_shared/telegram.ts';

const jsonHeaders = { ...corsHeaders, 'Content-Type': 'application/json' };
const MEDIA_BUCKET = 'expensa-media';

function response(body: Record<string, unknown>, status: number) {
  return new Response(JSON.stringify(body), { status, headers: jsonHeaders });
}

async function collectUserFiles(
  admin: ReturnType<typeof createAdminClient>,
  prefix: string,
  depth = 0,
): Promise<string[]> {
  if (depth > 8) throw new Error('Storage folder nesting limit exceeded');
  const paths: string[] = [];
  const pageSize = 100;
  for (let offset = 0; ; offset += pageSize) {
    const { data, error } = await admin.storage.from(MEDIA_BUCKET).list(prefix, {
      limit: pageSize,
      offset,
      sortBy: { column: 'name', order: 'asc' },
    });
    if (error) throw error;
    const entries = data ?? [];
    for (const entry of entries) {
      const path = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.id === null) paths.push(...await collectUserFiles(admin, path, depth + 1));
      else paths.push(path);
    }
    if (entries.length < pageSize) break;
  }
  return paths;
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
  if (req.method !== 'POST') return response({ error: 'Method not allowed' }, 405);

  const authorization = req.headers.get('Authorization') ?? '';
  const token = authorization.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!token) return response({ error: 'Unauthorized' }, 401);

  try {
    const admin = createAdminClient();
    const { data: userData, error: authError } = await admin.auth.getUser(token);
    const user = userData.user;
    if (authError || !user) return response({ error: 'Unauthorized' }, 401);

    const { data: bucket, error: bucketError } = await admin.storage.getBucket(MEDIA_BUCKET);
    if (bucketError && bucketError.statusCode !== '404') throw bucketError;
    if (bucket) {
      const userFiles = await collectUserFiles(admin, user.id);
      for (let start = 0; start < userFiles.length; start += 100) {
        const { error } = await admin.storage.from(MEDIA_BUCKET).remove(userFiles.slice(start, start + 100));
        if (error) throw error;
      }
    }

    const { error: deleteError } = await admin.auth.admin.deleteUser(user.id);
    if (deleteError) throw deleteError;
    return response({ deleted: true }, 200);
  } catch (error) {
    console.error('Account deletion failed');
    return response({ error: 'Account deletion failed. Please try again or contact support.' }, 500);
  }
});
