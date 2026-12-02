package io.nochaos.oop.stream.logpatterns;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;

import org.junit.jupiter.api.Test;

class MaskerTest {
    @Test
    void masksPersonalAndVariableValues() {
        assertEquals("user <email> logged in from <ip>", Masker.mask("user alice.smith+x@example.co.uk logged in from 10.0.0.5"));
        assertEquals("peer <ip> closed", Masker.mask("peer 2001:db8::8a2e:370:7334 closed"));
        assertEquals("peer <ip> closed", Masker.mask("peer 2001:0db8:85a3:0000:0000:8a2e:0370:7334 closed"));
        assertEquals("order <uuid> paid", Masker.mask("order 1b4e28ba-2fa1-11d2-883f-0016d3cca427 paid"));
        assertEquals("trace <hex> span <hex>", Masker.mask("trace 4bf92f3577b34da6a3ce929d0e0e4736 span 00f067aa0ba902b7"));
        assertEquals("cpf <id> cnpj <id>", Masker.mask("cpf 123.456.789-09 cnpj 12.345.678/0001-95"));
        assertEquals("card <card> charged", Masker.mask("card 4111 1111 1111 1111 charged"));
        assertEquals("card <card> charged", Masker.mask("card 4111111111111111 charged"));
        assertEquals("took <num> for <num> items, amount=<num>", Masker.mask("took 35ms for 12 items, amount=19.99"));
        assertEquals("at <ts> done", Masker.mask("at 2026-10-09T12:30:45.123Z done"));
        assertEquals("at <ts> done", Masker.mask("at 12:30:45 done"));
    }

    @Test
    void keepsWords() {
        assertEquals("Payment accepted via v2 api utf8 s3", Masker.mask("Payment accepted via v2 api utf8 s3"));
        assertEquals("don't retry", Masker.mask("don't retry"));
        assertEquals("connected to db-<num>", Masker.mask("connected to db-1"));
    }

    @Test
    void masksQuotedStringsButNotJsonKeys() {
        assertEquals("{\"user\":\"<str>\",\"n\":<num>}", Masker.mask("{\"user\":\"bob\",\"n\":3}"));
        assertEquals("query failed: '<str>'", Masker.mask("query failed: 'select * from users where id=4'"));
        assertEquals("unterminated \"quote", Masker.mask("unterminated \"quote"));
        assertEquals("say \"<str>\" now", Masker.mask("say \"hi \\\"there\\\"\" now"));
    }

    @Test
    void masksUrlQueryValues() {
        assertEquals("GET /search?q=<val>&page=<val> <num>", Masker.mask("GET /search?q=alice&page=2 200"));
    }

    @Test
    void noRawSecretSurvives() {
        String raw = "login ok email=bob@corp.io ip=192.168.1.20 cpf=111.222.333-44 card=5500-0000-0000-0004 token=\"abc\"";
        String m = Masker.mask(raw);
        for (String secret : new String[] {"bob@corp.io", "192.168.1.20", "111.222.333-44", "5500", "abc"}) {
            assertFalse(m.contains(secret), secret + " leaked in " + m);
        }
    }

    @Test
    void firstLineAndLineCount() {
        String stack = "\n  java.lang.IllegalStateException: boom\n\tat a.b.C.d(C.java:10)\n\tat a.b.C.e(C.java:20)\n";
        assertEquals("java.lang.IllegalStateException: boom", Masker.firstLine(stack));
        assertEquals(4, Masker.lineCount(stack));
        assertEquals(1, Masker.lineCount("one"));
        assertEquals("", Masker.firstLine(null));
        String huge = "x".repeat(10_000);
        assertEquals(Masker.MAX_BODY, Masker.firstLine(huge).length());
    }

    @Test
    void placeholdersAreStable() {
        String once = Masker.mask("user 42 from 10.1.2.3 id 1b4e28ba-2fa1-11d2-883f-0016d3cca427");
        assertEquals(once, Masker.mask(once));
        assertTrue(once.contains("<num>") && once.contains("<ip>") && once.contains("<uuid>"));
    }
}
