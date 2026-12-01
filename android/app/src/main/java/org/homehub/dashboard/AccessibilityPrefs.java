package org.homehub.dashboard;

/**
 * Device-level accessibility preferences. Not a credential: stored as a short plain string
 * and deliberately kept when the Home Assistant connection is forgotten.
 * Pure Java so host checks can run it without Android.
 */
final class AccessibilityPrefs {
    static final int[] DWELL_CHOICES_MS = {1000, 1500, 2000, 3000};
    static final AccessibilityPrefs DEFAULTS = new AccessibilityPrefs(false, false, 1500);
    final boolean largeTargets, dwell;
    final int dwellMs;

    private AccessibilityPrefs(boolean largeTargets, boolean dwell, int dwellMs) {
        this.largeTargets = largeTargets; this.dwell = dwell; this.dwellMs = dwellMs;
    }
    private static boolean allowed(int ms) { for (int choice : DWELL_CHOICES_MS) if (choice == ms) return true; return false; }

    /** Strict: only real booleans and one of the allowed durations are accepted. */
    static AccessibilityPrefs fromValues(Object large, Object dwell, Object ms) {
        if (!(large instanceof Boolean) || !(dwell instanceof Boolean) || !(ms instanceof Integer) || !allowed((Integer) ms))
            throw new IllegalArgumentException("invalid preferences");
        return new AccessibilityPrefs((Boolean) large, (Boolean) dwell, (Integer) ms);
    }
    String encode() { return "v1 " + (largeTargets ? 1 : 0) + " " + (dwell ? 1 : 0) + " " + dwellMs; }

    /** Anything unreadable or out of range falls back to the defaults (everything off). */
    static AccessibilityPrefs decode(String text) {
        if (text == null || text.length() > 32 || !text.matches("v1 [01] [01] [0-9]{3,4}")) return DEFAULTS;
        String[] part = text.split(" ");
        int ms = Integer.parseInt(part[3]);
        return allowed(ms) ? new AccessibilityPrefs(part[1].equals("1"), part[2].equals("1"), ms) : DEFAULTS;
    }
}
