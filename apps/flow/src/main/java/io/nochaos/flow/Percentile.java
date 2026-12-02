package io.nochaos.flow;

import org.apache.flink.table.annotation.DataTypeHint;
import org.apache.flink.table.annotation.FunctionHint;
import org.apache.flink.table.api.TableEnvironment;
import org.apache.flink.table.functions.AggregateFunction;

/** Approximate percentile with a fixed-size histogram, so its state never grows with cardinality.
 * Buckets are exponential (15% wide) from 0.1 up to about 4.6e8, which covers milliseconds,
 * bytes and counters; values below or beyond the edges land in the first or last bucket.
 * The estimate interpolates linearly inside the selected bucket and is clamped to the observed
 * min and max, so a single value is exact and the relative error is bounded by the bucket width.
 * Registered as PERCENTILE(x, p) plus the shortcuts P50(x), P95(x) and P99(x). */
@FunctionHint(output=@DataTypeHint("DOUBLE"))
public final class Percentile extends AggregateFunction<Double,Percentile.Histogram> {
    static final double FIRST=0.1,FACTOR=1.15;
    static final int BUCKETS=160;
    static final double[] BOUNDS=new double[BUCKETS];
    static{double b=FIRST;for(int i=0;i<BUCKETS;i++){BOUNDS[i]=b;b*=FACTOR;}}

    /** Flink-managed accumulator; public fields keep it a structured type. */
    public static class Histogram {
        public long[] counts=new long[BUCKETS];
        public long total;
        public double min=Double.POSITIVE_INFINITY,max=Double.NEGATIVE_INFINITY,p=0.5;
    }
    static int bucket(double value){
        if(!(value>FIRST))return 0;
        int index=(int)Math.ceil(Math.log(value/FIRST)/Math.log(FACTOR));
        return Math.min(Math.max(index,0),BUCKETS-1);
    }
    static void add(Histogram acc,Double value){
        if(value==null||value.isNaN()||value.isInfinite())return;
        acc.counts[bucket(value)]++;acc.total++;acc.min=Math.min(acc.min,value);acc.max=Math.max(acc.max,value);
    }
    static void remove(Histogram acc,Double value){
        if(value==null||value.isNaN()||value.isInfinite())return;
        int b=bucket(value);if(acc.counts[b]>0){acc.counts[b]--;acc.total--;}
    }
    static void combine(Histogram acc,Iterable<Histogram> others){
        for(Histogram o:others){for(int i=0;i<BUCKETS;i++)acc.counts[i]+=o.counts[i];acc.total+=o.total;acc.min=Math.min(acc.min,o.min);acc.max=Math.max(acc.max,o.max);acc.p=o.p;}
    }
    static Double estimate(Histogram acc){
        double p=acc.p;if(acc.total==0)return null;
        if(acc.total==1||p<=0)return acc.min;if(p>=1)return acc.max;
        double rank=p*acc.total;long seen=0;
        for(int i=0;i<BUCKETS;i++){
            long c=acc.counts[i];if(c==0)continue;
            if(seen+c>=rank){
                double low=Math.max(i==0?0:BOUNDS[i-1],acc.min),high=Math.min(BOUNDS[i],acc.max);if(high<low)high=low;
                double fraction=(rank-seen)/c;
                return low+(high-low)*Math.max(0,Math.min(1,fraction));
            }
            seen+=c;
        }
        return acc.max;
    }
    static void register(TableEnvironment env){
        env.createTemporarySystemFunction("PERCENTILE",new Percentile());
        env.createTemporarySystemFunction("P50",new Fixed(0.5));env.createTemporarySystemFunction("P95",new Fixed(0.95));env.createTemporarySystemFunction("P99",new Fixed(0.99));
    }
    static final java.util.Set<String> NAMES=java.util.Set.of("PERCENTILE","P50","P95","P99");

    @Override public Histogram createAccumulator(){return new Histogram();}
    public void accumulate(Histogram acc,Double value,Double percentile){
        if(percentile==null||percentile<0||percentile>1)throw new IllegalArgumentException("PERCENTILE expects p between 0 and 1.");
        acc.p=percentile;add(acc,value);
    }
    public void retract(Histogram acc,Double value,Double percentile){remove(acc,value);}
    public void merge(Histogram acc,Iterable<Histogram> others){combine(acc,others);}
    public void resetAccumulator(Histogram acc){java.util.Arrays.fill(acc.counts,0);acc.total=0;acc.min=Double.POSITIVE_INFINITY;acc.max=Double.NEGATIVE_INFINITY;}
    @Override public Double getValue(Histogram acc){return estimate(acc);}

    /** P50, P95 and P99: the same histogram with a constant percentile. */
    @FunctionHint(output=@DataTypeHint("DOUBLE"))
    public static final class Fixed extends AggregateFunction<Double,Histogram> {
        final double p;
        public Fixed(double p){this.p=p;}
        @Override public Histogram createAccumulator(){var h=new Histogram();h.p=p;return h;}
        public void accumulate(Histogram acc,Double value){acc.p=p;add(acc,value);}
        public void retract(Histogram acc,Double value){remove(acc,value);}
        public void merge(Histogram acc,Iterable<Histogram> others){combine(acc,others);acc.p=p;}
        public void resetAccumulator(Histogram acc){java.util.Arrays.fill(acc.counts,0);acc.total=0;acc.min=Double.POSITIVE_INFINITY;acc.max=Double.NEGATIVE_INFINITY;}
        @Override public Double getValue(Histogram acc){return estimate(acc);}
    }
}
