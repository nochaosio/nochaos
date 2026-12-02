#!/usr/bin/env bash
# Submits every OOP job to the Flink session cluster unless it is already
# running, so it is safe to run again (flink-submit in make dev, a post-install
# job in a Kubernetes deployment). OOP_JOBS limits it to a subset of job names.
# The usage aggregator measures ingestion (the Overview's live rates and the
# Usage numbers).
#
# The job registry takes extra jars: every /opt/flink/usrlib/jobs.d/<x>.jobs
# lists "<main class> <job name>" lines whose classes are in
# /opt/flink/usrlib/<x>.jar. An image built on this one adds its own jobs
# that way (docs/editions.md).
set -euo pipefail
F=/opt/flink/bin/flink
JM="${FLINK_JOBMANAGER:-flink-jobmanager:8081}"
USRLIB="${USRLIB:-/opt/flink/usrlib}"
# <jar>|<main class>|<job name>
JOBS=()
for job in usage.UsageAggregatorJob:usage-aggregator insights.TelemetryInsightsJob:telemetry-insights \
  analytics.TraceAnalyticsJob:trace-analytics logpatterns.LogPatternsJob:log-patterns schema.SchemaDriftJob:schema-drift; do
  JOBS+=("$USRLIB/oop-stream.jar|io.nochaos.oop.stream.${job%%:*}|${job##*:}")
done
for list in "$USRLIB"/jobs.d/*.jobs; do
  [ -e "$list" ] || continue
  jar="$USRLIB/$(basename "$list" .jobs).jar"
  [ -f "$jar" ] || { echo "$list: no $jar" >&2; exit 1; }
  while read -r cls name; do
    [ -n "$cls" ] && [ "${cls#\#}" = "$cls" ] && JOBS+=("$jar|$cls|$name")
  done <"$list"
done
until curl -fs "http://$JM/overview" | grep -q '"slots-total":[1-9]'; do echo "waiting for slots"; sleep 5; done
# A fixed JobID per job and build: the JobManager refuses a second submission
# of the same ID, so two submitters at once (Argo hook + a retry or a manual
# run) cannot start a job twice, and a running job whose ID is not
# this build's runs an older jar: it is stopped with a savepoint and this build
# starts from it, so a new image reaches the jobs.
running="$($F list -r -m "$JM" 2>/dev/null || true)"
failed=0
for job in "${JOBS[@]}"; do
  IFS='|' read -r JAR cls name <<<"$job"
  if [ -n "${OOP_JOBS:-}" ] && [[ ",$OOP_JOBS," != *",$name,"* ]]; then continue; fi
  BUILD=$(md5sum "$JAR" | cut -c1-12)
  id=$(printf '%s:%s' "$name" "$BUILD" | md5sum | cut -c1-32)
  current=$(sed -n "s/^.* : \([0-9a-f]\{32\}\) : $name (.*/\1/p" <<<"$running" | head -1)
  if [ "$current" = "$id" ]; then echo "$name already running (build $BUILD)"; continue; fi
  from=()
  if [ -n "$current" ]; then
    echo "$name runs another build ($current): stopping it with a savepoint"
    sp=$($F stop -m "$JM" "$current" 2>&1 | sed -n 's/.*Savepoint completed\. Path: //p' || true)
    if [ -n "$sp" ]; then
      from=(-s "$sp" -n)
    else
      # A job that keeps failing (RESTARTING/FAILING, e.g. on a record its
      # build cannot handle) can take no savepoint, and keeping it would
      # leave the fix that this build carries out forever. Cancel it: the
      # new build starts from the Kafka offsets committed at its last
      # checkpoint, and every job tolerates starting without state (see
      # UsageFunction: totals are seeded from usage_day/usage_minute).
      state=$(curl -fs "http://$JM/jobs/$current" | grep -o '"state":"[A-Z]*"' | head -1 | cut -d'"' -f4 || true)
      if [ "$state" = RESTARTING ] || [ "$state" = FAILING ] || [ "$state" = FAILED ]; then
        echo "$name is $state and cannot take a savepoint: cancelling it, the new build resumes from the committed offsets" >&2
        $F cancel -m "$JM" "$current" >/dev/null 2>&1 || true
      else
        echo "$name: no savepoint, the old build keeps running" >&2; failed=1; continue
      fi
    fi
  fi
  if ! out=$($F run -d -m "$JM" -D "\$internal.pipeline.job-id=$id" "${from[@]}" -c "$cls" "$JAR" 2>&1); then
    if grep -q "already reached a globally-terminal state" <<<"$out"; then
      $F run -d -m "$JM" "${from[@]}" -c "$cls" "$JAR"
    elif grep -q "has already been submitted" <<<"$out"; then
      echo "$name already running (submitted by another run)"
    else
      echo "$out" >&2; exit 1
    fi
  else
    echo "$out" | grep -v '^WARNING' || true
  fi
done
$F list -r -m "$JM"
exit "$failed"
