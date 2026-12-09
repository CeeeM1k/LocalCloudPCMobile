interface Window {
  localcloud?: {
    chooseFolder(currentPath?: string): Promise<string | null>;
  };
}
