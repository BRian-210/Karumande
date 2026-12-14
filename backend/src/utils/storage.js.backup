const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const STORAGE_PROVIDER = (process.env.STORAGE_PROVIDER || 'local').toLowerCase();

// Lazy require for S3 client
let S3Client, PutObjectCommand;
if (STORAGE_PROVIDER === 's3') {
  try {
    ({ S3Client, PutObjectCommand } = require('@aws-sdk/client-s3'));
  } catch (err) {
    console.error('Failed to load @aws-sdk/client-s3. Make sure it is installed.');
    throw err;
  }
}

function bufferToStream(buffer) {
  const stream = new Readable();
  stream.push(buffer);
  stream.push(null);
  return stream;
}

async function uploadLocal(buffer, remotePath) {
  const outPath = path.join(process.cwd(), 'public', remotePath.replace(/^\//, ''));
  await fs.promises.mkdir(path.dirname(outPath), { recursive: true });
  await fs.promises.writeFile(outPath, buffer);
  return { url: `/uploads/${path.basename(outPath)}`, path: outPath };
}

async function uploadS3(buffer, remotePath) {
  const bucket = process.env.AWS_S3_BUCKET;
  const region = process.env.AWS_REGION;
  if (!bucket) throw new Error('AWS_S3_BUCKET is not set');

  const client = new S3Client({ region });

  const params = {
    Bucket: bucket,
    Key: remotePath.replace(/^\//, ''),
    Body: buffer,
    ACL: 'private',
  };

  await client.send(new PutObjectCommand(params));

  const url = `https://${bucket}.s3.${region}.amazonaws.com/${params.Key}`;
  return { url, path: params.Key };
}

async function upload({ buffer, filename, folder = 'uploads' }) {
  const safeName = `${Date.now()}-${Math.round(Math.random() * 1e9)}-${filename}`;
  const remotePath = `${folder}/${safeName}`;

  if (STORAGE_PROVIDER === 's3') {
    return uploadS3(buffer, remotePath);
  }

  return uploadLocal(buffer, remotePath);
}

module.exports = {
  upload,
};
