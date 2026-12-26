-- Keep profile and goal images private. Existing stored public URLs are normalized
-- to object paths by the client before signed URLs are created for an owner.
update storage.buckets
set public = false,
    file_size_limit = 5242880,
    allowed_mime_types = array['image/jpeg', 'image/jpg', 'image/png', 'image/webp']
where id = 'expensa-media';

drop policy if exists "Users can read own media" on storage.objects;
create policy "Users can read own media"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'expensa-media'
    and (storage.foldername(name))[1] = auth.uid()::text
  );
