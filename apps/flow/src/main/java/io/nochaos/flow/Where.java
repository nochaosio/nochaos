package io.nochaos.flow;

import com.fasterxml.jackson.databind.JsonNode;
import java.io.Serializable;
import java.util.*;
import java.util.regex.Pattern;

/** Small, deterministic predicate over one normalized telemetry event.
 * It runs inside the Flink filter operator, before SQL and before any budget is consumed,
 * so a dynamic filter can select by status, route, trace or any attribute, not only by
 * env and service. Grammar (keywords are case-insensitive):
 *   expr   := or ; or := and (OR and)* ; and := not (AND not)* ; not := NOT not | atom
 *   atom   := '(' expr ')' | operand IS [NOT] NULL | operand [NOT] (LIKE|ILIKE|REGEXP) string
 *           | operand [NOT] IN '(' literal {, literal} ')' | operand [NOT] BETWEEN literal AND literal
 *           | operand (= | != | <> | < | <= | > | >=) operand
 *   operand := column | attributes.key | attr.key | $.key | resource.key | number | string | TRUE | FALSE
 * resource.key reads the OTLP resource only (falls back to attributes for uploaded events).
 * Columns are the telemetry fields. Comparisons are numeric when both sides are numbers,
 * otherwise textual. Any comparison with NULL is false; use IS NULL. */
final class Where implements Serializable {
    static final int MAX_LENGTH=2000,MAX_NODES=200;
    static final Set<String> KEYWORDS=Set.of("AND","OR","NOT","LIKE","ILIKE","REGEXP","IN","IS","NULL","BETWEEN","TRUE","FALSE");
    final String source;
    private transient Node compiled;
    private Where(String source,Node compiled){this.source=source;this.compiled=compiled;}
    /** Returns null for a blank condition; throws IllegalArgumentException with a position otherwise. */
    static Where parse(String text){
        if(text==null||text.isBlank())return null;
        if(text.length()>MAX_LENGTH)throw new IllegalArgumentException("Condition longer than "+MAX_LENGTH+" characters.");
        var parser=new Parser(text.strip());Node node=parser.expression();parser.expect(Token.END,"end of condition");
        return new Where(text.strip(),node);
    }
    static boolean valid(String text){try{parse(text);return true;}catch(IllegalArgumentException e){return false;}}
    boolean matches(JsonNode row){
        Node node=compiled;if(node==null){node=new Parser(source).expression();compiled=node;}
        return node.test(row);
    }
    @Override public String toString(){return source;}

    // ---- values -------------------------------------------------------------------------
    static Object value(JsonNode node){
        if(node==null||node.isMissingNode()||node.isNull())return null;
        if(node.isNumber())return node.asDouble();
        if(node.isBoolean())return node.asBoolean();
        if(node.isTextual())return node.asText();
        return node.toString();
    }
    static Double number(Object v){
        if(v instanceof Number n)return n.doubleValue();
        if(v instanceof String s){try{return Double.valueOf(s.strip());}catch(NumberFormatException e){return null;}}
        return null;
    }
    static int compare(Object a,Object b){
        Double x=number(a),y=number(b);
        if(x!=null&&y!=null&&(a instanceof Number||b instanceof Number))return Double.compare(x,y);
        return text(a).compareTo(text(b));
    }
    static String text(Object v){return v instanceof Number n&&n.doubleValue()==Math.rint(n.doubleValue())&&Math.abs(n.doubleValue())<1e15?Long.toString(n.longValue()):String.valueOf(v);}

    // ---- AST ----------------------------------------------------------------------------
    interface Node extends Serializable {boolean test(JsonNode row);}
    interface Operand extends Serializable {Object get(JsonNode row);}
    record Column(String field) implements Operand {public Object get(JsonNode row){return value(row.path(field));}}
    record Attribute(String key) implements Operand {public Object get(JsonNode row){return value(row.path("attributes").path(key));}}
    record Resource(String key) implements Operand {public Object get(JsonNode row){JsonNode r=row.path("resource");return value(r.isObject()?r.path(key):row.path("attributes").path(key));}}
    record Literal(Object constant) implements Operand {public Object get(JsonNode row){return constant;}}
    record And(Node left,Node right) implements Node {public boolean test(JsonNode r){return left.test(r)&&right.test(r);}}
    record Or(Node left,Node right) implements Node {public boolean test(JsonNode r){return left.test(r)||right.test(r);}}
    record Not(Node inner) implements Node {public boolean test(JsonNode r){return !inner.test(r);}}
    record IsNull(Operand operand,boolean negate) implements Node {public boolean test(JsonNode r){return (operand.get(r)==null)!=negate;}}
    record Compare(Operand left,String op,Operand right) implements Node {
        public boolean test(JsonNode r){Object a=left.get(r),b=right.get(r);if(a==null||b==null)return false;int c=compare(a,b);
            return switch(op){case "="->c==0;case "!="->c!=0;case "<"->c<0;case "<="->c<=0;case ">"->c>0;default->c>=0;};}
    }
    record Match(Operand operand,Pattern pattern,boolean negate) implements Node {
        public boolean test(JsonNode r){Object v=operand.get(r);if(v==null)return false;return pattern.matcher(text(v)).find()!=negate;}
    }
    record In(Operand operand,List<Object> values,boolean negate) implements Node {
        public boolean test(JsonNode r){Object v=operand.get(r);if(v==null)return false;boolean hit=false;for(Object x:values)if(compare(v,x)==0){hit=true;break;}return hit!=negate;}
    }
    record Between(Operand operand,Object low,Object high,boolean negate) implements Node {
        public boolean test(JsonNode r){Object v=operand.get(r);if(v==null)return false;boolean in=compare(v,low)>=0&&compare(v,high)<=0;return in!=negate;}
    }

    // ---- parser -------------------------------------------------------------------------
    enum Token {IDENT,NUMBER,STRING,OP,LPAREN,RPAREN,COMMA,END}
    static final class Parser {
        final String text;int at,nodes;Token token;String lexeme;
        Parser(String text){this.text=text;next();}
        IllegalArgumentException error(String message){return new IllegalArgumentException("Invalid condition at position "+(at+1)+": "+message+".");}
        void next(){
            while(at<text.length()&&Character.isWhitespace(text.charAt(at)))at++;
            if(at>=text.length()){token=Token.END;lexeme="";return;}
            char c=text.charAt(at);
            if(c=='('){token=Token.LPAREN;lexeme="(";at++;return;}if(c==')'){token=Token.RPAREN;lexeme=")";at++;return;}if(c==','){token=Token.COMMA;lexeme=",";at++;return;}
            if(c=='\''){var sb=new StringBuilder();at++;for(;;){if(at>=text.length())throw error("text without a closing quote");char d=text.charAt(at++);if(d=='\''){if(at<text.length()&&text.charAt(at)=='\''){sb.append('\'');at++;continue;}break;}sb.append(d);}token=Token.STRING;lexeme=sb.toString();return;}
            if(Character.isDigit(c)||(c=='-'&&at+1<text.length()&&Character.isDigit(text.charAt(at+1)))){int start=at++;while(at<text.length()&&(Character.isDigit(text.charAt(at))||text.charAt(at)=='.'))at++;token=Token.NUMBER;lexeme=text.substring(start,at);return;}
            if(Character.isLetter(c)||c=='_'||c=='$'){int start=at++;while(at<text.length()&&(Character.isLetterOrDigit(text.charAt(at))||"_.$-".indexOf(text.charAt(at))>=0))at++;token=Token.IDENT;lexeme=text.substring(start,at);return;}
            for(String op:new String[]{"<=",">=","!=","<>","=","<",">"})if(text.startsWith(op,at)){token=Token.OP;lexeme=op.equals("<>")?"!=":op;at+=op.length();return;}
            throw error("unexpected character '"+c+"'");
        }
        boolean keyword(String word){return token==Token.IDENT&&lexeme.equalsIgnoreCase(word);}
        boolean accept(String word){if(keyword(word)){next();return true;}return false;}
        void expect(Token expected,String what){if(token!=expected)throw error("expected "+what);next();}
        void count(){if(++nodes>MAX_NODES)throw error("condition too complex");}
        Node expression(){Node left=and();while(accept("OR")){count();left=new Or(left,and());}return left;}
        Node and(){Node left=not();while(accept("AND")){count();left=new And(left,not());}return left;}
        Node not(){if(accept("NOT")){count();return new Not(not());}return atom();}
        Node atom(){
            count();
            if(token==Token.LPAREN){next();Node inner=expression();expect(Token.RPAREN,"')'");return inner;}
            Operand left=operand();
            if(accept("IS")){boolean negate=accept("NOT");if(!accept("NULL"))throw error("expected NULL");return new IsNull(left,negate);}
            boolean negate=accept("NOT");
            if(keyword("LIKE")||keyword("ILIKE")||keyword("REGEXP")){
                String kind=lexeme.toUpperCase(Locale.ROOT);next();if(token!=Token.STRING)throw error("expected quoted text after "+kind);
                Pattern pattern;try{pattern=kind.equals("REGEXP")?Pattern.compile(lexeme):Pattern.compile("^"+likeToRegex(lexeme)+"$",kind.equals("ILIKE")?Pattern.CASE_INSENSITIVE|Pattern.UNICODE_CASE:0);}catch(Exception e){throw error("invalid regular expression");}
                next();return new Match(left,pattern,negate);
            }
            if(accept("IN")){expect(Token.LPAREN,"'('");var values=new ArrayList<>();do{values.add(literal());}while(token==Token.COMMA&&consumeComma());expect(Token.RPAREN,"')'");return new In(left,values,negate);}
            if(accept("BETWEEN")){Object low=literal();if(!accept("AND"))throw error("expected AND in BETWEEN");Object high=literal();return new Between(left,low,high,negate);}
            if(negate)throw error("expected LIKE, IN or BETWEEN after NOT");
            if(token!=Token.OP)throw error("expected a comparison operator");String op=lexeme;next();
            return new Compare(left,op,operand());
        }
        boolean consumeComma(){next();return true;}
        Object literal(){
            if(token==Token.NUMBER){Object v=parseNumber();next();return v;}
            if(token==Token.STRING){String v=lexeme;next();return v;}
            if(accept("TRUE"))return Boolean.TRUE;if(accept("FALSE"))return Boolean.FALSE;
            throw error("expected a number or text");
        }
        Object parseNumber(){try{return Double.valueOf(lexeme);}catch(NumberFormatException e){throw error("invalid number");}}
        Operand operand(){
            if(token==Token.NUMBER||token==Token.STRING||keyword("TRUE")||keyword("FALSE"))return new Literal(literal());
            if(token!=Token.IDENT)throw error("expected a column, attribute or value");
            String name=lexeme;next();
            if(KEYWORDS.contains(name.toUpperCase(Locale.ROOT)))throw error("'"+name+"' cannot be used as a column");
            if(name.regionMatches(true,0,"resource.",0,9)){String key=name.substring(9);if(key.isEmpty())throw error("provide the resource attribute key");return new Resource(key);}
            for(String prefix:new String[]{"attributes.","attr.","$."})if(name.regionMatches(true,0,prefix,0,prefix.length())){String key=name.substring(prefix.length());if(key.isEmpty())throw error("provide the attribute key");return new Attribute(key);}
            String column=name.toLowerCase(Locale.ROOT);
            if(!Engine.COLUMNS.contains(column))throw error("unknown column '"+name+"'; use attributes.<key> or resource.<key> for attributes");
            return new Column(column);
        }
        static String likeToRegex(String like){var sb=new StringBuilder();for(char c:like.toCharArray()){if(c=='%')sb.append(".*");else if(c=='_')sb.append('.');else sb.append(Pattern.quote(String.valueOf(c)));}return sb.toString();}
    }
}
