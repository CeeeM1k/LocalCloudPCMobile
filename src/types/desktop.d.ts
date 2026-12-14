interface LocalCloudDesktopPreferences {
  minimizeToTray: boolean;
  launchAtStartup: boolean;
}

interface Window {
  localCloudDesktop?: {
    getPreferences(): Promise<LocalCloudDesktopPreferences>;
    setPreferences(
      preferences: Partial<LocalCloudDesktopPreferences>,
    ): Promise<LocalCloudDesktopPreferences>;
    pickDirectory(): Promise<string | null>;
  };
}
