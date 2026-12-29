// Paints Android's launch screen the app's own background, so opening the app is not a white
// flash before the first screen. Android 12 and later read the theme; earlier ones the colour.
const { AndroidConfig, withAndroidColors, withAndroidStyles } = require("expo/config-plugins");

module.exports = (config) => {
  const colour = config.backgroundColor;
  config = withAndroidColors(config, (c) => {
    c.modResults = AndroidConfig.Colors.assignColorValue(c.modResults, { name: "splashscreen_background", value: colour });
    return c;
  });
  return withAndroidStyles(config, (c) => {
    c.modResults = AndroidConfig.Styles.assignStylesValue(c.modResults, {
      add: true,
      parent: { name: "Theme.App.SplashScreen", parent: "AppTheme" },
      name: "android:windowSplashScreenBackground",
      value: colour,
      targetApi: "31",
    });
    return c;
  });
};
