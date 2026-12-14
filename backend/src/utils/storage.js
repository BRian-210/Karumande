const fs = require('fs'); const path = require('path'); const { Readable } = require('stream')
const WebSocket = require('ws');
const STORAGE_PROVIDER = (process.env.STORAGE_PROVIDER || 'local').toLowerCase();

const PUBLIC_BUCKET = process.env.SUPABASE_PUBLIC_BUCKET || 'school-public';
const PRIVATE_BUCKET = process.env.SUPABASE_PRIVATE_BUCKET || 'Karumande-school';

let supabase;
let S3Client;
let PutObjectCommand;

function getSupabase() {
  if (supabase) return supabase;

  const { createClient } = require('@supabase/supabase-js');

  const url = process.env.SUPABASE_URL;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url || !serviceRoleKey) {
    throw new Error(
      'SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY must be configured.'
    );
  }

  supabase = createClient(url, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
    realtime: {
      transport: WebSocket,
    },
  });

  return supabase;
}

function getS3() {
  if (!S3Client) {
    ({ S3Client, PutObjectCommand } = require('@aws-sdk/client-s3'));
  }

  const region = process.env.AWS_REGION;
  if (!process.env.AWS_S3_BUCKET || !region) {
    throw new Error('AWS_S3_BUCKET and AWS_REGION must be configured.');
  }

  return new S3Client({ region });
}

function safeSegment(value) {
  return String(value || '')
    .normalize('NFKC')
    .replace(/[^a-zA-Z0-9._-]/g, '-')
    .replace(/-+/g, '-')
    .replace(/^\.+/, '')
    .slice(0, 120) || 'file';
}

function safeObjectPath(folder, filename) {
  const parts = String(folder || 'uploads')
    .replace(/\\/g, '/')
    .split('/')
    .filter(Boolean)
    .map(safeSegment);

  const safeFilename = safeSegment(filename);
  return [...parts, safeFilename].join('/');
}

function isPrivateFolder(folder) {
  const normalized = String(folder || '')
    .replace(/\\/g, '/')
    .toLowerCase();

  return (
    normalized.includes('admission') ||
    normalized.includes('student') ||
    normalized.includes('staff') ||
    normalized.includes('teacher') ||
    normalized.includes('profile') ||
    normalized.includes('certificate') ||
    normalized.includes('document')
  );
}

async function uploadLocal(buffer, objectPath) {
  const outputPath = path.join(
    path.resolve(__dirname, '../..'),
    'public',
    'uploads',
    ...objectPath.split('/')
  );

  await fs.promises.mkdir(path.dirname(outputPath), { recursive: true });
  await fs.promises.writeFile(outputPath, buffer);

  return {
    provider: 'local',
    bucket: null,
    path: objectPath,
    storagePath: objectPath,
    url: `/uploads/${objectPath}`,
  };
}

async function uploadS3(buffer, objectPath, contentType) {
  const client = getS3();
  const bucket = process.env.AWS_S3_BUCKET;

  await client.send(
    new PutObjectCommand({
      Bucket: bucket,
      Key: objectPath,
      Body: buffer,
      ContentType: contentType || 'application/octet-stream',
      ACL: 'private',
    })
  );

  return {
    provider: 's3',
    bucket,
    path: objectPath,
    storagePath: objectPath,
    url: null,
  };
}

async function uploadSupabase(
  buffer,
  objectPath,
  { visibility, contentType } = {}
) {
  const client = getSupabase();

  const bucket = visibility === 'public'
    ? PUBLIC_BUCKET
    : PRIVATE_BUCKET;

  const { data, error } = await client.storage
    .from(bucket)
    .upload(objectPath, buffer, {
      contentType: contentType || 'application/octet-stream',
      cacheControl: '3600',
      upsert: false,
    });

  if (error) {
    throw new Error(`Supabase Storage upload failed: ${error.message}`);
  }

  let url = null;

  if (visibility === 'public') {
    const result = client.storage
      .from(bucket)
      .getPublicUrl(data.path);

    url = result.data.publicUrl;
  }

  return {
    provider: 'supabase',
    bucket,
    path: data.path,
    storagePath: data.path,
    url,
    isPublic: visibility === 'public',
  };
}

async function upload({
  buffer,
  filename,
  folder = 'uploads',
  visibility,
  contentType,
}) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('Storage upload requires a Buffer.');
  }

  if (!filename) {
    throw new Error('A filename is required for storage upload.');
  }

  // Private is the safe default. Public uploads must be explicitly requested.
  const resolvedVisibility =
    visibility === 'public' && !isPrivateFolder(folder)
      ? 'public'
      : 'private';

  const uniqueName =
    `${Date.now()}-${require('crypto').randomUUID()}-${safeSegment(filename)}`;

  const objectPath = safeObjectPath(folder, uniqueName);

  if (STORAGE_PROVIDER === 'supabase') {
    return uploadSupabase(buffer, objectPath, {
      visibility: resolvedVisibility,
      contentType,
    });
  }

  if (STORAGE_PROVIDER === 's3') {
    return uploadS3(buffer, objectPath, contentType);
  }

  return uploadLocal(buffer, objectPath);
}

async function uploadImage({
  buffer,
  filename,
  folder = 'images',
  visibility = 'private',
  contentType,
}) {
  if (!Buffer.isBuffer(buffer)) {
    throw new TypeError('Image upload requires a Buffer.');
  }
  if (!filename) {
    throw new Error('A filename is required for image upload.');
  }
  if (!['public', 'private'].includes(visibility)) {
    throw new Error('Image visibility must be public or private.');
  }

  const uniqueName =
    `${Date.now()}-${require('crypto').randomUUID()}-${safeSegment(filename)}`;
  const objectPath = safeObjectPath(folder, uniqueName);
  return uploadSupabase(buffer, objectPath, { visibility, contentType });
}

function toStorageReference(uploadResult) {
  return {
    provider: uploadResult.provider,
    bucket: uploadResult.bucket,
    path: uploadResult.path,
    url: uploadResult.url || null,
  };
}

function parseImageReference(value) {
  if (!value) return null;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) return null;
    if (trimmed.startsWith('{')) {
      try {
        return parseImageReference(JSON.parse(trimmed));
      } catch {
        return { url: value };
      }
    }
    if (trimmed.startsWith('supabase://')) {
      const remainder = trimmed.slice('supabase://'.length);
      const separator = remainder.indexOf('/');
      if (separator > 0) {
        return {
          provider: 'supabase',
          bucket: remainder.slice(0, separator),
          path: remainder.slice(separator + 1),
        };
      }
    }
    return { url: value };
  }
  if (typeof value !== 'object' || Array.isArray(value)) return null;
  if (value.original) return parseImageReference(value.original);
  if (typeof value.url === 'string' && value.url) return { url: value.url };
  if (value.provider === 'supabase' && value.bucket && value.path) {
    return { provider: value.provider, bucket: value.bucket, path: value.path };
  }
  return null;
}

async function resolveImageUrl(value, expiresIn = 3600) {
  const reference = parseImageReference(value);
  if (!reference) return null;
  if (reference.url) return reference.url;

  if (reference.bucket === PUBLIC_BUCKET) {
    const result = getSupabase().storage.from(PUBLIC_BUCKET).getPublicUrl(reference.path);
    return result.data.publicUrl;
  }

  return createSignedUrl({
    bucket: reference.bucket,
    path: reference.path,
    expiresIn,
  });
}

async function createSignedUrl({ bucket, path: objectPath, expiresIn = 300 }) {
  if (!bucket || !objectPath) {
    throw new Error('A bucket and storage path are required.');
  }

  if (![PRIVATE_BUCKET, PUBLIC_BUCKET].includes(bucket)) {
    throw new Error('Invalid storage bucket.');
  }

  if (bucket === PUBLIC_BUCKET) {
    throw new Error('Signed URLs are not needed for public files.');
  }

  const seconds = Math.min(Math.max(Number(expiresIn) || 300, 60), 3600);

  const { data, error } = await getSupabase()
    .storage
    .from(bucket)
    .createSignedUrl(objectPath, seconds);

  if (error) {
    throw new Error(`Could not create signed URL: ${error.message}`);
  }

  return data.signedUrl;
}

async function removeImage({ bucket, path: objectPath }) {
  if (![PRIVATE_BUCKET, PUBLIC_BUCKET].includes(bucket) || !objectPath) {
    throw new Error('A valid Supabase image bucket and path are required.');
  }
  const { error } = await getSupabase().storage.from(bucket).remove([objectPath]);
  if (error) {
    throw new Error(`Supabase Storage deletion failed: ${error.message}`);
  }
}

module.exports = {
  upload,
  uploadImage,
  toStorageReference,
  resolveImageUrl,
  createSignedUrl,
  removeImage,
};
