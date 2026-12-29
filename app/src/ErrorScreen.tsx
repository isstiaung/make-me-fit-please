import { Component, type ReactNode } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { leaveServer } from "./leave";
import { c, f } from "./theme";
import { Tap } from "./ui";

/** Shown in place of the app when a screen breaks, which would otherwise close it with no reason given. */
export class ErrorScreen extends Component<{ children: ReactNode }, { broke: boolean }> {
  state = { broke: false };
  static getDerivedStateFromError = () => ({ broke: true });
  render() {
    if (!this.state.broke) return this.props.children;
    const leave = () =>
      Alert.alert("Connect to a different server?", "This phone forgets the address and the key. Workout changes that have not reached your server are lost. Progress photos stay on this phone.", [
        { text: "Cancel", style: "cancel" },
        { text: "Forget this server", style: "destructive", onPress: () => void leaveServer().then(() => this.setState({ broke: false })) },
      ]);
    return (
      <View style={s.center}>
        <Text style={s.title}>Something went wrong</Text>
        <Text style={s.body}>This screen could not be shown. What is on your server is safe. If it keeps happening, check that your server and this app are both up to date.</Text>
        <Tap style={s.button} onPress={() => this.setState({ broke: false })} accessibilityRole="button">
          <Text style={s.buttonText}>Try again</Text>
        </Tap>
        <Tap style={s.ghost} onPress={leave} accessibilityRole="button">
          <Text style={s.body}>Connect to a different server</Text>
        </Tap>
      </View>
    );
  }
}

const s = StyleSheet.create({
  center: { flex: 1, justifyContent: "center", padding: 24, gap: 14 },
  title: { color: c.text, fontFamily: f.bold, fontSize: 20 },
  body: { color: c.text, fontFamily: f.regular, fontSize: 15, lineHeight: 22 },
  button: { backgroundColor: c.accent, borderRadius: 14, paddingVertical: 14, alignItems: "center" },
  buttonText: { color: c.accentInk, fontFamily: f.bold, fontSize: 16 },
  ghost: { borderColor: c.line, borderWidth: 1, borderRadius: 14, paddingVertical: 13, alignItems: "center" },
});
