import { Component, type ReactNode } from "react";
import { Alert, StyleSheet, Text, View } from "react-native";
import { leaveServer } from "./leave";
import { c, f } from "./theme";
import { Tap } from "./ui";
import { say } from "./text";

/** Shown in place of the app when a screen breaks, which would otherwise close it with no reason given. */
export class ErrorScreen extends Component<{ children: ReactNode }, { broke: boolean }> {
  state = { broke: false };
  static getDerivedStateFromError = () => ({ broke: true });
  render() {
    if (!this.state.broke) return this.props.children;
    const leave = () =>
      Alert.alert(say.errorScreen.connectToADifferentServer, say.errorScreen.thisPhoneForgetsTheAddress, [
        { text: say.common.cancel, style: "cancel" },
        { text: say.errorScreen.forgetThisServer, style: "destructive", onPress: () => void leaveServer().then(() => this.setState({ broke: false })) },
      ]);
    return (
      <View style={s.center}>
        <Text style={s.title}>{say.errorScreen.somethingWentWrong}</Text>
        <Text style={s.body}>{say.errorScreen.thisScreenCouldNotBe}</Text>
        <Tap style={s.button} onPress={() => this.setState({ broke: false })} accessibilityRole="button">
          <Text style={s.buttonText}>{say.common.tryAgain}</Text>
        </Tap>
        <Tap style={s.ghost} onPress={leave} accessibilityRole="button">
          <Text style={s.body}>{say.common.connectToADifferentServer}</Text>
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
