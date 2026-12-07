# Troubleshooting

The app links here from its own screens; keep these headings stable.

## Linux setup

Shortcuts and pasting depend on the desktop session.

- **Pasting into other apps.** Install a typing tool and pick it in Settings
  (or leave it on Auto): `wtype` or `dotool` on Wayland, `xdotool` on X11.
  `ydotool` works on both but needs its daemon running. Without one, the text
  is still copied to the clipboard.
- **Global shortcuts on Wayland.** Most Wayland desktops don't let apps grab
  keys. Bind a key in your desktop's own shortcut settings to run
  `adaptive-dictation --toggle-transcription` instead; the running app picks
  it up. `--cancel` stops a recording.
- **Overlay in the wrong place or missing.** The overlay uses GTK layer shell
  where available; set `HANDY_NO_GTK_LAYER_SHELL=1` to turn that off.

## Shortcuts stopped working on macOS (Secure Input)

When an app turns on macOS Secure Input (a password field, a terminal with
"Secure Keyboard Entry", some password managers), no other app receives
global shortcuts until it turns it off again. The app shows a warning while
this happens.

1. Close the password field or the app that holds it, or turn off "Secure
   Keyboard Entry" in your terminal's menu.
2. To find which app holds it, run
   `ioreg -l -w 0 | grep kCGSSessionSecureInputPID` in Terminal and look up
   the process id in Activity Monitor.
3. Logging out and back in clears it if nothing else does.
