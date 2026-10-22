import fs from "fs";
import path from "path";

import transporter from "../config/email.config";
import ApiError from "../errors/api-error";

const logoPath = path.join(__dirname, "../images/VIPHive_logo_light.png");

const sendEmail = async (
  to: string | string[],
  subject: string,
  text: string,
  html: string,
) => {
  try {
    await transporter.sendMail({
      from: process.env.EMAIL_FROM || process.env.EMAIL_USER,
      to,
      subject,
      text,
      html,
      attachments: [
        {
          content: fs.readFileSync(logoPath),
          filename: "VIPHive_logo_light.png",
          cid: "viphive-logo",
        },
      ],
    });
  } catch (error) {
    console.error("Email Error:", error.message);

    throw new ApiError(503, "Unable to send email. Please try again later.");
  }
};

export default sendEmail;
