# Security

Please report security problems privately: open the repository's **Security** tab and choose
**Report a vulnerability**. Don't open a public issue for them.

One person looks after this project, in their own time, so an answer can take a while.

Useful to include: what you found, how to reproduce it, and which part it affects (the server in
`worker/`, the partner page, or the Android app in `app/`).

## How it is protected

- One person, one server, one app key. The key opens everything, including export and restore.
- The key is a random 192-bit value, compared in constant time. The project keeps it in the
  phone's secure storage and as a Cloudflare secret. Setup shows it once, as text and as a code to
  scan, and saves it nowhere. A picture of that code is a copy of the key.
- The partner page needs a random link and a PIN (five wrong tries lock it for 15 minutes), or a
  Cloudflare Access sign-in that the server verifies itself. With neither set it does not exist.
- The app contacts your server and, once a day, GitHub's public list of releases. There is no
  tracking and there are no crash reports. (Version 1.2 is the exception: its code scanner was Google's
  ML Kit, which reports the phone's model and how it is used to Google, never what you scan. Update to
  1.2.1 or later, which reads the code itself.) The server contacts an AI provider and Hevy only if you add
  keys for them. Your AI key is kept as one secret together with its provider's address, and is sent nowhere else.
