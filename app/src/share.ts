import { Linking, Share } from "react-native";

/** Opens WhatsApp with the message filled in; the chat is picked and sent by hand. */
export async function sendOnWhatsApp(message: string): Promise<void> {
  try {
    await Linking.openURL(`whatsapp://send?text=${encodeURIComponent(message)}`);
  } catch {
    // WhatsApp is not installed or refused the link: fall back to the system share sheet.
    await Share.share({ message });
  }
}
