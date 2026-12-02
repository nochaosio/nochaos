package io.nochaos.oop.stream.logpatterns;

import java.util.List;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Replaces variable and personal values of a log line with typed placeholders
 * before anything is tokenized, kept in state or written to a database. The
 * platform's per-tenant masking runs after Kafka (tenant-router), so this job
 * sees raw lines and must not let an email, an IP or a card number reach a
 * template or an example.
 *
 * Rules run in order; earlier rules win (a UUID is never read as a number, a
 * card number never as four numbers). Placeholders contain no digits, so no
 * later rule touches them.
 */
public final class Masker {
    private Masker() {}

    /** Longest body considered, in characters. */
    public static final int MAX_BODY = 2048;

    private record Rule(Pattern pattern, String replacement) {}

    // URL query values: /search?q=alice&page=2 -> /search?q=<val>&page=<val>.
    private static final Rule QUERY = new Rule(Pattern.compile("([?&][^=\\s&#?]{1,64}=)[^&\\s#\"']*"), "$1<val>");
    private static final Rule EMAIL = new Rule(Pattern.compile("[A-Za-z0-9._%+-]{1,64}@[A-Za-z0-9-]{1,63}(?:\\.[A-Za-z0-9-]{1,63})*\\.[A-Za-z]{2,24}"), "<email>");

    /** Rules that run after quoted strings are masked. */
    private static final List<Rule> RULES = List.of(
            new Rule(Pattern.compile("(?i)\\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\\b"), "<uuid>"),
            // ISO 8601 and common log timestamps, before IPv6 and numbers eat their parts.
            new Rule(Pattern.compile("\\b\\d{4}-\\d{2}-\\d{2}(?:[T ]\\d{2}:\\d{2}(?::\\d{2}(?:[.,]\\d{1,9})?)?(?:Z|[+-]\\d{2}:?\\d{2})?)?\\b"), "<ts>"),
            new Rule(Pattern.compile("\\b\\d{2}:\\d{2}:\\d{2}(?:[.,]\\d{1,9})?\\b"), "<ts>"),
            new Rule(Pattern.compile("(?i)(?<![\\w:])(?:(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4}|(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{0,4}::(?:[0-9a-f]{1,4}:){0,6}[0-9a-f]{1,4})(?![\\w:])"), "<ip>"),
            new Rule(Pattern.compile("\\b(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)(?:\\.(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)){3}(?::\\d{1,5})?\\b"), "<ip>"),
            // Brazilian CPF / CNPJ (formatted) and card-like groups of digits.
            new Rule(Pattern.compile("\\b\\d{2}\\.\\d{3}\\.\\d{3}/\\d{4}-\\d{2}\\b"), "<id>"),
            new Rule(Pattern.compile("\\b\\d{3}\\.\\d{3}\\.\\d{3}-\\d{2}\\b"), "<id>"),
            new Rule(Pattern.compile("\\b\\d{4}([ -]?)\\d{4}\\1\\d{4}\\1\\d{1,7}\\b"), "<card>"),
            // Hex ids: 6+ hex characters with at least one digit (keeps words like "accepted").
            new Rule(Pattern.compile("(?i)\\b(?:0x[0-9a-f]+|(?=[0-9a-f]*\\d)(?=[0-9a-f]*[a-f])[0-9a-f]{6,})\\b"), "<hex>"),
            // Numbers with an optional unit; not inside words (v2, utf8, s3 stay words).
            new Rule(Pattern.compile("(?i)(?<![\\w.])[-+]?\\d+(?:[.,]\\d+)*(?:ms|us|µs|ns|s|m|h|d|kb|mb|gb|kib|mib|gib|b|%)?(?![\\w])"), "<num>"));

    /** Masks one line (already bounded). */
    public static String mask(String line) {
        if (line == null || line.isEmpty()) return "";
        String s = apply(apply(line, QUERY), EMAIL);
        s = maskQuoted(s);
        for (Rule r : RULES) s = apply(s, r);
        return s;
    }

    private static String apply(String s, Rule r) {
        Matcher m = r.pattern.matcher(s);
        return m.find() ? m.replaceAll(r.replacement) : s;
    }

    /**
     * Quoted strings become "<str>" (or '<str>'), except JSON-style keys: a
     * double-quoted string followed by a colon keeps its text. A single quote
     * only opens a string after a non-word character, so "don't" stays a word.
     * A quote that is never closed is left as it is.
     */
    static String maskQuoted(String s) {
        StringBuilder out = null;
        int copied = 0;
        int i = 0;
        while (i < s.length()) {
            char q = s.charAt(i);
            boolean opens = q == '"' || (q == '\'' && (i == 0 || !Character.isLetterOrDigit(s.charAt(i - 1))));
            if (!opens) {
                i++;
                continue;
            }
            int end = closing(s, i + 1, q);
            if (end < 0) {
                i++;
                continue;
            }
            int after = end + 1;
            while (after < s.length() && s.charAt(after) == ' ') after++;
            boolean key = q == '"' && after < s.length() && s.charAt(after) == ':';
            if (!key) {
                if (out == null) out = new StringBuilder(s.length());
                out.append(s, copied, i).append(q).append("<str>").append(q);
                copied = end + 1;
            }
            i = end + 1;
        }
        if (out == null) return s;
        return out.append(s, copied, s.length()).toString();
    }

    private static int closing(String s, int from, char q) {
        for (int i = from; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\\') {
                i++;
            } else if (c == q) {
                return i;
            } else if (c == '\n') {
                return -1;
            }
        }
        return -1;
    }

    /** The first non-blank line of a body, bounded to MAX_BODY characters. */
    public static String firstLine(String body) {
        if (body == null) return "";
        String s = body.length() > MAX_BODY ? body.substring(0, MAX_BODY) : body;
        int start = 0;
        while (start < s.length()) {
            int end = nextBreak(s, start);
            String line = s.substring(start, end).strip();
            if (!line.isEmpty()) return line;
            start = end + 1;
        }
        return "";
    }

    /** Number of lines in a body (1 for a single line), counted on the bounded body. */
    public static int lineCount(String body) {
        if (body == null || body.isEmpty()) return 1;
        String s = body.length() > MAX_BODY ? body.substring(0, MAX_BODY) : body.stripTrailing();
        int n = 1;
        for (int i = 0; i < s.length(); i++) if (s.charAt(i) == '\n') n++;
        return n;
    }

    private static int nextBreak(String s, int from) {
        for (int i = from; i < s.length(); i++) {
            char c = s.charAt(i);
            if (c == '\n' || c == '\r') return i;
        }
        return s.length();
    }
}
