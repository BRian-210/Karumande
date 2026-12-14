const bcrypt = require("bcryptjs");
const { randomUUID } = require("crypto");
const { connectDB } = require("../config/db");
const { query } = require("../data/repositories");

(async () => {
  try {
    // Connect to the database
    await connectDB();

    const admissionNumber = "ADM202661550";

    // Get the student
    const studentResult = await query(
      `SELECT * FROM public.students WHERE admission_number = $1`,
      [admissionNumber]
    );

    if (studentResult.rows.length === 0) {
      console.log("❌ Student not found.");
      return;
    }

    const student = studentResult.rows[0];

    // Check if the student already has an account
    if (student.user_id) {
      console.log("✅ Student already has a login account.");
      return;
    }

    // Hash the admission number as the initial password
    const passwordHash = await bcrypt.hash(admissionNumber, 12);

    // Create the user account
    const userResult = await query(
      `
      INSERT INTO public.users
      (
        id,
        name,
        email,
        password_hash,
        role,
        is_active,
        must_change_password,
        created_at,
        updated_at
      )
      VALUES
      ($1,$2,$3,$4,'student',true,true,NOW(),NOW())
      RETURNING id
      `,
      [
        randomUUID(),
        student.name,
        null, // Students log in with admission number
        passwordHash,
      ]
    );

    // Link the student to the user account
    await query(
      `
      UPDATE public.students
      SET user_id = $1
      WHERE id = $2
      `,
      [userResult.rows[0].id, student.id]
    );

    console.log("✅ Student account created successfully.");
  } catch (err) {
    console.error("❌ Error creating student account:");
    console.error(err);
  }
})();