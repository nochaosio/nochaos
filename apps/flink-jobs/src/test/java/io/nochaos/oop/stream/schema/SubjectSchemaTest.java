package io.nochaos.oop.stream.schema;

import static org.junit.jupiter.api.Assertions.*;

import io.nochaos.oop.stream.common.Keys;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;

class SubjectSchemaTest {
    static final long T0 = 1_800_000_000_000L; // aligned to 10 minutes
    static final long MIN = 60_000L;

    /** An attribute on every record of an observation: name:type, or name:type:distinct values. */
    static Observation obs(int minute, int records, String... attrs) {
        Observation o = new Observation();
        o.tenant = "abcdefgh";
        o.environment = "prod";
        o.service = "checkout";
        o.signal = "traces";
        o.subject = "GET /items";
        o.minute = T0 + minute * MIN;
        o.minTs = o.minute;
        o.maxTs = o.minute + 30_000;
        o.records = records;
        for (String spec : attrs) {
            String[] p = spec.split(":");
            String scope = p[0].startsWith("@") ? "resource" : "attribute";
            String name = p[0].replace("@", "");
            Observation.Attr a = new Observation.Attr();
            a.scope = scope;
            a.name = name;
            a.count = records;
            a.types.put(p[1], (long) records);
            a.sketch = Sketch.create();
            int distinct = p.length > 2 ? Integer.parseInt(p[2]) : 3;
            for (int i = 0; i < distinct; i++) Sketch.add(a.sketch, Sketch.mix(i * 7919L));
            o.attrs.put(Observation.Attr.key(scope, name), a);
        }
        return o;
    }

    static List<SchemaChange> run(SubjectSchema s, Observation... os) {
        List<SchemaChange> out = new ArrayList<>();
        for (Observation o : os) s.add(o, out::add);
        return out;
    }

    static final String[] BASE = {"http.request.method:string", "http.route:string", "http.response.status_code:int", "@service.name:string"};

    static String[] with(String[] base, String... more) {
        List<String> l = new ArrayList<>(List.of(base));
        l.addAll(List.of(more));
        return l.toArray(new String[0]);
    }

    @Test
    void learnsSilentlyForTenMinutes() {
        SubjectSchema s = new SubjectSchema();
        List<SchemaChange> out = new ArrayList<>();
        for (int m = 0; m <= 10; m++) out.addAll(run(s, obs(m, 20, BASE)));
        assertFalse(s.learned, "minute 10 is still open");
        out.addAll(run(s, obs(11, 20, BASE)));
        assertTrue(s.learned);
        assertTrue(out.isEmpty(), out.toString());
        assertEquals(4, s.attrs.size());
        assertEquals("int", s.attrs.get("attribute/http.response.status_code").type);
    }

    @Test
    void addedTypeChangedRenameDeprecatedAndRemoved() {
        SubjectSchema s = new SubjectSchema();
        List<SchemaChange> out = new ArrayList<>();
        for (int m = 0; m <= 19; m++) out.addAll(run(s, obs(m, 20, BASE)));
        assertTrue(out.isEmpty());
        // Minute 20: user.id appears, the status code arrives as a string.
        out.addAll(run(s, obs(20, 20, "http.request.method:string", "http.route:string", "http.response.status_code:string", "user.id:string", "@service.name:string")));
        out.addAll(run(s, obs(21, 20, "http.request.method:string", "http.status_code:int", "user.id:string", "@service.name:string")));
        // Minute 20 is judged when minute 21 starts.
        assertEquals(2, out.size(), out.toString());
        SchemaChange type = out.get(0), added = out.get(1);
        assertEquals(SchemaChange.TYPE_CHANGED, type.kind);
        assertEquals("http.response.status_code", type.attribute);
        assertEquals("int", type.oldValue);
        assertEquals("string", type.newValue);
        assertEquals(SchemaChange.ADDED, added.kind);
        assertEquals("user.id", added.attribute);
        assertEquals("attribute", added.scope);
        assertEquals("string", added.newValue);
        assertEquals(T0 + 21 * MIN, added.detectedAt);
        assertEquals(Keys.id("abcdefgh", "prod", "checkout", "traces", "GET /items", SchemaChange.ADDED, "user.id", Long.toString(T0 + 20 * MIN)), added.id);

        // From minute 21 the service sends the deprecated http.status_code and no http.route.
        out.clear();
        for (int m = 22; m <= 36; m++) out.addAll(run(s, obs(m, 20, "http.request.method:string", "http.status_code:int", "user.id:string", "@service.name:string")));
        List<String> kinds = out.stream().map(c -> c.kind + " " + c.attribute).toList();
        assertEquals(List.of(
                "semconv_rename http.status_code",
                "deprecated_attribute http.status_code",
                "attribute_removed http.route"), kinds, out.toString());
        SchemaChange rename = out.get(0);
        assertEquals("http.response.status_code", rename.oldValue);
        assertEquals("http.status_code", rename.newValue);
        assertEquals("http.response.status_code", out.get(1).newValue);
        assertEquals("string", out.get(2).oldValue);
        assertEquals(T0 + 36 * MIN, out.get(2).detectedAt, "removed after 15 absent minutes (21..35)");
        // The stable name left too, silently: it was replaced by its deprecated twin.
        assertNull(s.attrs.get("attribute/http.response.status_code"));
        assertNull(s.attrs.get("attribute/http.route"));
        // Relearned: the current schema is what the service sends now.
        assertEquals(4, s.snapshot().rows.size());
        // Each change once: the same traffic for another hour adds nothing.
        out.clear();
        for (int m = 37; m <= 100; m++) out.addAll(run(s, obs(m, 20, "http.request.method:string", "http.status_code:int", "user.id:string", "@service.name:string")));
        assertTrue(out.isEmpty(), out.toString());
    }

    @Test
    void aKeySeenBrieflyIsNotReportedAsRemoved() {
        SubjectSchema s = new SubjectSchema();
        List<SchemaChange> out = new ArrayList<>();
        for (int m = 0; m <= 19; m++) run(s, obs(m, 20, BASE));
        for (int m = 20; m <= 22; m++) out.addAll(run(s, obs(m, 20, with(BASE, "feature.flag:string"))));
        for (int m = 23; m <= 60; m++) out.addAll(run(s, obs(m, 20, BASE)));
        assertEquals(List.of("attribute_added"), out.stream().map(c -> c.kind).toList());
    }

    @Test
    void steadyTrafficWithOptionalKeysGivesNothing() {
        SubjectSchema s = new SubjectSchema();
        List<SchemaChange> out = new ArrayList<>();
        for (int m = 0; m < 120; m++) {
            String[] attrs = m % 3 == 0 ? with(BASE, "cache.hit:bool") : BASE;
            if (m % 40 == 5) attrs = with(attrs, "error.type:string"); // rare key, seen during learning
            out.addAll(run(s, obs(m, 20, attrs)));
        }
        assertTrue(out.isEmpty(), out.toString());
        assertNotNull(s.attrs.get("attribute/cache.hit"));
        assertNotNull(s.attrs.get("attribute/error.type"), "an optional key is not removed");
    }

    @Test
    void typeFlappingIsReportedAtMostHourly() {
        SubjectSchema s = new SubjectSchema();
        List<SchemaChange> out = new ArrayList<>();
        for (int m = 0; m <= 11; m++) run(s, obs(m, 20, BASE));
        for (int m = 12; m < 30; m++) {
            String t = m % 2 == 0 ? "string" : "int";
            out.addAll(run(s, obs(m, 20, "http.request.method:string", "http.route:string", "http.response.status_code:" + t, "@service.name:string")));
        }
        assertEquals(1, out.size(), out.toString());
        assertEquals(SchemaChange.TYPE_CHANGED, out.get(0).kind);
    }

    @Test
    void cardinalityJumpAgainstTheLearnedBaseline() {
        SubjectSchema s = new SubjectSchema();
        List<SchemaChange> out = new ArrayList<>();
        // 30 minutes (three windows) at ~20 distinct user ids per window, then 5000.
        for (int m = 0; m < 30; m++) out.addAll(run(s, obs(m, 20, "http.route:string:5", "user_id:string:20")));
        for (int m = 30; m < 40; m++) out.addAll(run(s, obs(m, 600, "http.route:string:5", "user_id:string:5000")));
        out.addAll(run(s, obs(40, 20, "http.route:string:5", "user_id:string:20")));
        assertEquals(1, out.size(), out.toString());
        SchemaChange c = out.get(0);
        assertEquals(SchemaChange.CARDINALITY_JUMP, c.kind);
        assertEquals("user_id", c.attribute);
        long before = Long.parseLong(c.oldValue), after = Long.parseLong(c.newValue);
        assertTrue(before >= 15 && before <= 30, c.oldValue);
        assertTrue(after > 3000, c.newValue);
        assertEquals(T0 + 40 * MIN, c.detectedAt);
        // Relearned: the same level again is not another jump.
        for (int m = 41; m < 60; m++) out.addAll(run(s, obs(m, 600, "http.route:string:5", "user_id:string:5000")));
        assertEquals(1, out.size(), out.toString());
        assertTrue(s.snapshot().rows.stream().anyMatch(r -> r.attribute.equals("user_id") && r.cardinality > 3000));
    }

    @Test
    void attributeKeysAreBoundedAndTheLimitReportedOnce() {
        SubjectSchema s = new SubjectSchema();
        List<SchemaChange> out = new ArrayList<>();
        String[] many = new String[SubjectSchema.MAX_ATTRS + 20];
        for (int i = 0; i < many.length; i++) many[i] = "k" + i + ":int";
        for (int m = 0; m <= 13; m++) out.addAll(run(s, obs(m, 20, many)));
        assertEquals(SubjectSchema.MAX_ATTRS, s.attrs.size());
        assertEquals(1, out.size(), out.toString());
        assertEquals(SchemaChange.LIMIT_REACHED, out.get(0).kind);
        assertTrue(s.overflow > 0);
    }

    @Test
    void lateObservationsCountInTheOpenMinute() {
        SubjectSchema s = new SubjectSchema();
        for (int m = 0; m <= 11; m++) run(s, obs(m, 20, BASE));
        List<SchemaChange> out = run(s, obs(12, 20, BASE), obs(5, 3, with(BASE, "late.key:string")), obs(13, 20, BASE));
        assertEquals(1, out.size());
        assertEquals("late.key", out.get(0).attribute);
        assertEquals(T0 + 13 * MIN, out.get(0).detectedAt);
    }
}
