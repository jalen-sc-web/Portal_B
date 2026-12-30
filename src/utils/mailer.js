import { isEmailAllowed } from "../mail/mailConfig.js";
import { sendPasswordResetEmail } from "../mail/index.js";

export { isEmailAllowed, sendPasswordResetEmail };

export default {
  isEmailAllowed,
  sendPasswordResetEmail,
};
