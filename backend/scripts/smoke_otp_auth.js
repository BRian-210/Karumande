#!/usr/bin/env node
require('dotenv').config();

const BASE_URL = (process.env.BASE_URL || 'http://localhost:3000').replace(/\/$/, '');

async function fetchJson(url, options = {}) {
  const response = await fetch(url, {
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    ...options,
  });

  const text = await response.text();
  let data = {};
  try { data = text ? JSON.parse(text) : {}; } catch (_) { data = { raw: text }; }

  return { response, data };
}

async function main() {
  const phone = process.env.TEST_PHONE || '';
  const otp = process.env.TEST_OTP || '';
  const password = process.env.TEST_PASSWORD || '';
  const email = process.env.TEST_EMAIL || '';
  const admissionNo = process.env.TEST_ADMISSION_NO || '';

  if (!phone && !email && !admissionNo) {
    console.log('OTP auth smoke test requires one of:');
    console.log('  TEST_PHONE=<number>');
    console.log('  TEST_EMAIL=<email> or TEST_ADMISSION_NO=<admission> with TEST_PASSWORD=<password>');
    console.log('Example:');
    console.log('  BASE_URL=http://localhost:3000 TEST_PHONE=+254712345678 TEST_OTP=123456 node scripts/smoke_otp_auth.js');
    process.exit(0);
  }

  if (phone) {
    console.log(`Requesting OTP for ${phone}...`);
    const requestBody = otp ? { phone, testOtp: otp } : { phone };
    const { response, data } = await fetchJson(`${BASE_URL}/api/auth/request-otp`, {
      method: 'POST',
      body: JSON.stringify(requestBody),
    });

    console.log('request-otp status:', response.status);
    console.log('request-otp body:', data);

    if (!response.ok) {
      console.log('OTP request failed. Ensure the phone belongs to an active account.');
      process.exit(1);
    }

    if (!otp) {
      console.log('OTP request succeeded. Set TEST_OTP to continue the verification step.');
      process.exit(0);
    }

    console.log(`Verifying OTP ${otp} for ${phone}...`);
    const verify = await fetchJson(`${BASE_URL}/api/auth/verify-otp`, {
      method: 'POST',
      body: JSON.stringify({ phone, otp, testOtp: otp }),
    });

    console.log('verify-otp status:', verify.response.status);
    console.log('verify-otp body:', verify.data);

    if (!verify.response.ok) {
      process.exit(1);
    }

    const token = verify.data.token;
    if (!token) {
      console.error('No JWT returned after OTP verification.');
      process.exit(1);
    }

    console.log('OTP auth smoke test passed: JWT issued after OTP verification.');
    process.exit(0);
  }

  if (email || admissionNo) {
    const body = email
      ? { email, password }
      : { admissionNo, password };

    console.log('Attempting password login using regular auth flow...');
    const result = await fetchJson(`${BASE_URL}/api/auth/login`, {
      method: 'POST',
      body: JSON.stringify(body),
    });

    console.log('login status:', result.response.status);
    console.log('login body:', result.data);

    if (!result.response.ok) {
      process.exit(1);
    }

    if (!result.data.token) {
      console.error('Login response did not include a JWT token.');
      process.exit(1);
    }

    console.log('Password login smoke test passed.');
    process.exit(0);
  }
}

main().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
