package io.nochaos.oop.stream.deploy;

import java.util.ArrayList;
import java.util.List;

/** Verdict of one operation at the latest checkpoint. A Flink POJO. */
public class OpVerdict {
    public String verdict = Verdicts.PENDING;
    public String comparison = Verdicts.NONE;
    public boolean uncertain;
    public List<String> reasons = new ArrayList<>();

    public OpVerdict() {}

    static OpVerdict of(Verdicts.Result r) {
        OpVerdict v = new OpVerdict();
        v.verdict = r.verdict();
        v.comparison = r.comparison();
        v.uncertain = r.uncertain();
        v.reasons = new ArrayList<>(r.reasons());
        return v;
    }
}
