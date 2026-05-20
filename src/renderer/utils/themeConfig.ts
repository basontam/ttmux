// Warp Terminal 官方主题配色（来自 warpdotdev/themes 仓库）

export interface ThemeColors {
  bgPrimary: string
  bgSecondary: string
  bgTertiary: string
  bgHover: string
  textPrimary: string
  textSecondary: string
  textMuted: string
  textPlaceholder: string
  accent: string
  accentGreen: string
  border: string
  borderSubtle: string
}

export interface XtermThemeColors {
  background: string
  foreground: string
  cursor: string
  cursorAccent: string
  selectionBackground: string
  black: string
  red: string
  green: string
  yellow: string
  blue: string
  magenta: string
  cyan: string
  white: string
  brightBlack: string
  brightRed: string
  brightGreen: string
  brightYellow: string
  brightBlue: string
  brightMagenta: string
  brightCyan: string
  brightWhite: string
}

export const themes: Record<string, { ui: ThemeColors; xterm: XtermThemeColors }> = {
  light: {
    ui: {
      bgPrimary: '#ffffff',
      bgSecondary: '#f8f8f8',
      bgTertiary: '#f5f5f5',
      bgHover: '#efefef',
      textPrimary: '#111111',
      textSecondary: '#333333',
      textMuted: '#666666',
      textPlaceholder: '#999999',
      accent: '#00c2ff',
      accentGreen: '#10a778',
      border: '#e5e5e5',
      borderSubtle: '#f0f0f0',
    },
    xterm: {
      background: '#ffffff',
      foreground: '#111111',
      cursor: '#111111',
      cursorAccent: '#ffffff',
      selectionBackground: 'rgba(0, 194, 255, 0.15)',
      black: '#212121',
      red: '#c30771',
      green: '#10a778',
      yellow: '#a89c14',
      blue: '#008ec4',
      magenta: '#523c79',
      cyan: '#20a5ba',
      white: '#e0e0e0',
      brightBlack: '#212121',
      brightRed: '#fb007a',
      brightGreen: '#5fd7af',
      brightYellow: '#f3e430',
      brightBlue: '#20bbfc',
      brightMagenta: '#6855de',
      brightCyan: '#4fb8cc',
      brightWhite: '#f1f1f1',
    },
  },
  dark: {
    ui: {
      bgPrimary: '#000000',
      bgSecondary: '#111111',
      bgTertiary: '#1a1a1a',
      bgHover: '#2a2a2a',
      textPrimary: '#ffffff',
      textSecondary: '#e0e0e0',
      textMuted: '#999999',
      textPlaceholder: '#666666',
      accent: '#00c2ff',
      accentGreen: '#b4fa72',
      border: '#333333',
      borderSubtle: '#222222',
    },
    xterm: {
      background: '#000000',
      foreground: '#ffffff',
      cursor: '#ffffff',
      cursorAccent: '#000000',
      selectionBackground: 'rgba(0, 194, 255, 0.25)',
      black: '#616161',
      red: '#ff8272',
      green: '#b4fa72',
      yellow: '#fefdc2',
      blue: '#a5d5fe',
      magenta: '#ff8ffd',
      cyan: '#d0d1fe',
      white: '#f1f1f1',
      brightBlack: '#8e8e8e',
      brightRed: '#ffc4bd',
      brightGreen: '#d6fcb9',
      brightYellow: '#fefdd5',
      brightBlue: '#c1e3fe',
      brightMagenta: '#ffb1fe',
      brightCyan: '#e5e6fe',
      brightWhite: '#feffff',
    },
  },
}

export type ThemeName = keyof typeof themes
