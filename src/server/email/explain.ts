/** Says what to fix when an email couldn't be sent. For whoever runs the site, not for members. */
export function explainEmailError(err: unknown): string {
  const { code, message = "" } = (err ?? {}) as { code?: string; message?: string };
  switch (code) {
    case "EDNS":
      return "There's no mail server at that address. Check the part of SMTP_URL after the @.";
    case "EAUTH":
    case "ENOAUTH":
      return `The mail server refused the username or password in SMTP_URL. ${said(message)} If the password contains symbols like @ or /, they have to be percent-encoded.`;
    case "ETIMEDOUT":
      return "The mail server didn't answer. Many hosting companies block the usual ports, so try another one your provider offers.";
    case "ESOCKET":
    case "ETLS":
    case "ECONNECTION":
      if (/ECONNREFUSED/.test(message)) return "Nothing is listening on that port. Check the port in SMTP_URL.";
      return "Couldn't make a secure connection. Use smtps:// with port 465, or smtp:// with port 587.";
    case "EENVELOPE":
    case "EMESSAGE":
      return `The mail server refused the message. ${said(message)} Most often, EMAIL_FROM isn't on a domain your provider has verified.`;
    default:
      return message || "Something went wrong, and the mail server didn't say what.";
  }
}

const said = (message: string) => `It said: ${message.replace(/\s+/g, " ").slice(0, 300)}.`.replace(/\.\.$/, ".");
