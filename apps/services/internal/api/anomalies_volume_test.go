package api

import "testing"

func TestJudgeVolumeStoppedAndSpike(t *testing.T) {
	c := newVolumeCounts()
	// ledger: 120 records in the hour before, none now -> stopped
	c.hour["ledger"], c.day["ledger"] = 120, 2000
	// checkout: 1435 minutes x 20/min over the day, 15 x 200/min now -> spike (10x)
	c.day["checkout"], c.hour["checkout"], c.recent["checkout"] = 1425*20, 60*20, 15*200
	// cart: steady
	c.day["cart"], c.hour["cart"], c.recent["cart"] = 1425*30, 60*30, 15*31
	// nightly: a job that sent a little hours ago, nothing in the last hour -> not stopped
	c.day["nightly"] = 50
	// trickle: 0.2/min in the hour before, none now -> too little to call it stopped
	c.hour["trickle"] = 12
	// born 2 hours ago at 20/min, now 30/min: not a spike although the
	// 24-hour mean would be tiny
	c.day["young"], c.hour["young"], c.recent["young"], c.seen["young"] = 105*20, 60*20, 15*30, 105
	// born 30 minutes ago at 50/min: too young to judge
	c.day["baby"], c.hour["baby"], c.recent["baby"], c.seen["baby"] = 15*5, 15*5, 15*50, 15
	got := map[string]string{}
	for _, r := range judgeVolume(c) {
		got[r.Service] = r.Kind
		if (r.Kind != "") != r.Verdict.Anomalous {
			t.Fatalf("%s: kind %q but anomalous %v", r.Service, r.Kind, r.Verdict.Anomalous)
		}
	}
	want := map[string]string{"ledger": "stopped", "checkout": "spike", "cart": "", "nightly": "", "trickle": "", "young": "", "baby": ""}
	for k, v := range want {
		if got[k] != v {
			t.Errorf("%s: got %q, want %q", k, got[k], v)
		}
	}
	if rows := judgeVolume(c); !rows[0].Verdict.Anomalous || !rows[1].Verdict.Anomalous || rows[2].Verdict.Anomalous {
		t.Fatal("anomalies first")
	}
}
