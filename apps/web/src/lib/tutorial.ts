const STORAGE_KEY = 'numera-rush:tutorial-v1';

export function hasSeenTutorial(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    // Unavailable storage: do not nag on every load.
    return true;
  }
}

export function markTutorialSeen(): void {
  try {
    localStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // Ignore: the overlay still closes for this session.
  }
}
