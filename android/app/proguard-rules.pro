# Keep Capacitor core and native plugin classes used via reflection
-keep class com.getcapacitor.** { *; }
-keep class com.capacitorjs.** { *; }
-keep class ee.forgr.capacitor.** { *; }
-keep class io.capawesome.capacitorjs.** { *; }

# Keep @PluginMethod annotated methods
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
}

# Keep WebView JS bridge methods
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}
