-- Anyone may upload a new photo to report-photos. No update or delete
-- policy exists, so existing photos cannot be overwritten or removed.
create policy "anon can upload report photos"
on storage.objects for insert
to anon
with check (bucket_id = 'report-photos');

-- Only compressed WebP (or JPEG fallback) and untouched HEIC/HEIF are accepted.
update storage.buckets
set file_size_limit    = 10485760, -- 10 MB, room for HEIC files uploaded as-is
    allowed_mime_types = array['image/webp', 'image/jpeg', 'image/heic', 'image/heif']
where id = 'report-photos';
