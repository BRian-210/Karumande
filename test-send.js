require('dotenv').config();

const testPhone = process.argv[2];
const testEmail = process.argv[3];

async function main() {
  if (testPhone) {
    console.log('--- Testing SMS ---');
    try {
      const sendSMS = require('./src/utils/sendSms');
      const result = await sendSMS({
        to: testPhone,
        message: 'Test message from Karumande diagnostic script.',
      });
      console.log('SMS result:', JSON.stringify(result, null, 2));
    } catch (err) {
      console.error('SMS threw an error:', err.message);
    }
  }

  if (testEmail) {
    console.log('--- Testing Email ---');
    try {
      const sendEmail = require('./src/utils/sendEmail');
      const result = await sendEmail({
        to: testEmail,
        subject: 'Karumande diagnostic test email',
        html: '<p>This is a test email from the diagnostic script.</p>',
        text: 'This is a test email from the diagnostic script.',
      });
      console.log('Email result:', JSON.stringify(result, null, 2));
    } catch (err) {
      console.error('Email threw an error:', err.message);
    }
  }
}

main();
