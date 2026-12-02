package io.nochaos.flow;
import org.junit.jupiter.api.Test;
import java.util.List;
import static org.junit.jupiter.api.Assertions.*;
class PercentileTest {
 @Test void singleValueIsExactAndEmptyIsNull(){
  var f=new Percentile();var acc=f.createAccumulator();assertNull(f.getValue(acc));
  f.accumulate(acc,748.0,0.95);assertEquals(748.0,f.getValue(acc));
  f.accumulate(acc,20.0,0.95);assertEquals(20.0,new Percentile.Fixed(0).getValue(copy(acc,0)));assertEquals(748.0,new Percentile.Fixed(1).getValue(copy(acc,1)));
 }
 @Test void boundedErrorOnUniformDistribution(){
  var f=new Percentile.Fixed(0.95);var acc=f.createAccumulator();
  for(int i=1;i<=1000;i++)f.accumulate(acc,(double)i);
  double p95=f.getValue(acc);assertTrue(p95>=900&&p95<=1000,"p95="+p95);
  var median=new Percentile.Fixed(0.5);var m=median.createAccumulator();for(int i=1;i<=1000;i++)median.accumulate(m,(double)i);double p50=median.getValue(m);assertTrue(Math.abs(p50-500)<=75,"p50="+p50);
 }
 @Test void mergeAndRetractKeepCounts(){
  var f=new Percentile.Fixed(0.99);var a=f.createAccumulator();var b=f.createAccumulator();
  for(int i=0;i<50;i++)f.accumulate(a,10.0);for(int i=0;i<50;i++)f.accumulate(b,1000.0);
  f.merge(a,List.of(b));assertEquals(100,a.total);assertTrue(f.getValue(a)>=900);
  for(int i=0;i<50;i++)f.retract(a,1000.0);assertEquals(50,a.total);assertTrue(f.getValue(a)<=10.0*Percentile.FACTOR,"within one bucket: "+f.getValue(a));
  f.accumulate(a,null);assertEquals(50,a.total);f.accumulate(a,Double.NaN);assertEquals(50,a.total);
 }
 @Test void rejectsInvalidPercentile(){var f=new Percentile();assertThrows(IllegalArgumentException.class,()->f.accumulate(f.createAccumulator(),1.0,1.5));}
 static Percentile.Histogram copy(Percentile.Histogram h,double p){var c=new Percentile.Histogram();c.counts=h.counts.clone();c.total=h.total;c.min=h.min;c.max=h.max;c.p=p;return c;}
}
