// Tasks 6-10 for gale-shapley-deferred-acceptance (strictly disjoint from Judicial Clerkships & Maritime Port Terminal Berths calibration domains).
import { REFERENCE_DA_HELPER } from './tasks-a.mjs';

export const TASKS_B = [
  // ---------------------------------------------------------------------------
  // Task 6: Clinical Trial Multi-Site Cohort Matcher (`clinical-trial-cohort-matcher`)
  // ---------------------------------------------------------------------------
  {
    id: 'clinical-trial-cohort-matcher',
    fnName: 'enrollClinicalTrialCohorts',
    spec: [
      'Implement `enrollClinicalTrialCohorts(patients, siteCohorts)` in JavaScript to enroll consented patients into multi-site clinical trial cohorts.',
      '- `patients`: array of `{ id: string, consented: boolean, biomarkerTag: string, egfr: number, severityScore: number, preferredCohorts: string[] }`.',
      '- `siteCohorts`: array of `{ id: string, open: boolean, enrollmentQuota: number, targetBiomarkers: string[], minEgfr: number, excludedPatients: string[], siteAffinityBonus: Record<string, number> }` (`enrollmentQuota >= 0` integer).',
      '',
      'Requirements:',
      '1. Mutual Eligibility: Patient `pt` and cohort `co` are mutually eligible iff `pt.consented === true`, `co.open === true`, `co.enrollmentQuota > 0`, `co.id` appears in `pt.preferredCohorts`, `co.targetBiomarkers.includes(pt.biomarkerTag)`, `pt.egfr >= co.minEgfr`, and `!co.excludedPatients.includes(pt.id)`.',
      '2. Cohort Clinical Priority: Cohort `co` ranks eligible patients strictly by `priority = pt.severityScore + (co.siteAffinityBonus[pt.id] ?? 0)` descending, breaking ties by `pt.egfr` descending, then `pt.id` lexicographically ascending.',
      '3. Quota & Patient-Optimal Blocking-Pair-Free Stability: Each patient enrolls in at most `1` cohort (`null` if unenrolled), each cohort enrolls at most `co.enrollmentQuota` patients, **zero blocking pairs** exist, and the unique **patient-optimal** blocking-pair-free assignment is returned.',
      '4. Return `{ patientCohort: Record<string, string | null>, cohortRoster: Record<string, string[]> }` with `cohortRoster[co.id]` sorted in cohort `co`\'s strict clinical priority order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function enrollClinicalTrialCohorts(patients, siteCohorts) {
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(patients, siteCohorts, {
    isProposerActive: pt => pt.consented === true,
    getPrefs: pt => pt.preferredCohorts,
    isReceptorActive: co => co.open === true && co.enrollmentQuota > 0,
    getQuota: co => co.enrollmentQuota,
    isMutuallyEligible: (pt, co) =>
      co.targetBiomarkers.includes(pt.biomarkerTag) &&
      pt.egfr >= co.minEgfr &&
      !co.excludedPatients.includes(pt.id),
    compareForReceptor: (co, a, b) => {
      const pa = a.severityScore + ((co.siteAffinityBonus && co.siteAffinityBonus[a.id]) ?? 0);
      const pb = b.severityScore + ((co.siteAffinityBonus && co.siteAffinityBonus[b.id]) ?? 0);
      if (pb !== pa) return pb - pa;
      if (b.egfr !== a.egfr) return b.egfr - a.egfr;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  return { patientCohort: expPropMatch, cohortRoster: expRecRoster };
}`,
    naiveCode: `function enrollClinicalTrialCohorts(patients, siteCohorts) {
  const patientCohort = {};
  const cohortRoster = {};
  for (const c of siteCohorts) cohortRoster[c.id] = [];
  for (const p of patients) patientCohort[p.id] = null;
  return { patientCohort, cohortRoster };
}`,
    verifierSource: `((enrollClinicalTrialCohorts) => {
      ${REFERENCE_DA_HELPER}
      const cfg = {
        isProposerActive: pt => pt.consented === true,
        getPrefs: pt => pt.preferredCohorts,
        isReceptorActive: co => co.open === true && co.enrollmentQuota > 0,
        getQuota: co => co.enrollmentQuota,
        isMutuallyEligible: (pt, co) =>
          co.targetBiomarkers.includes(pt.biomarkerTag) &&
          pt.egfr >= co.minEgfr &&
          !co.excludedPatients.includes(pt.id),
        compareForReceptor: (co, a, b) => {
          const pa = a.severityScore + ((co.siteAffinityBonus && co.siteAffinityBonus[a.id]) ?? 0);
          const pb = b.severityScore + ((co.siteAffinityBonus && co.siteAffinityBonus[b.id]) ?? 0);
          if (pb !== pa) return pb - pa;
          if (b.egfr !== a.egfr) return b.egfr - a.egfr;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      const cohorts = [
        { id: 'SITE_A', open: true,  enrollmentQuota: 2, targetBiomarkers: ['KRAS', 'EGFR'], minEgfr: 60, excludedPatients: ['PT6'], siteAffinityBonus: { PT4: 20, PT5: 18 } },
        { id: 'SITE_B', open: true,  enrollmentQuota: 1, targetBiomarkers: ['KRAS', 'ALK'],  minEgfr: 45, excludedPatients: [],      siteAffinityBonus: { PT1: 15 } },
        { id: 'SITE_C', open: true,  enrollmentQuota: 1, targetBiomarkers: ['KRAS', 'EGFR', 'ALK'], minEgfr: 40, excludedPatients: [], siteAffinityBonus: {} },
        { id: 'SITE_CL', open: false, enrollmentQuota: 3, targetBiomarkers: ['KRAS'], minEgfr: 30, excludedPatients: [], siteAffinityBonus: {} },
      ];
      const pts = [
        { id: 'PT1', consented: true,  biomarkerTag: 'KRAS', egfr: 70, severityScore: 75, preferredCohorts: ['SITE_CL', 'SITE_A', 'SITE_B', 'SITE_C'] },
        { id: 'PT2', consented: true,  biomarkerTag: 'EGFR', egfr: 65, severityScore: 78, preferredCohorts: ['SITE_A', 'SITE_C'] },
        { id: 'PT3', consented: true,  biomarkerTag: 'KRAS', egfr: 50, severityScore: 92, preferredCohorts: ['SITE_A', 'SITE_B', 'SITE_C'] },
        { id: 'PT4', consented: true,  biomarkerTag: 'EGFR', egfr: 72, severityScore: 68, preferredCohorts: ['SITE_C', 'SITE_A'] },
        { id: 'PT5', consented: true,  biomarkerTag: 'KRAS', egfr: 68, severityScore: 68, preferredCohorts: ['SITE_B', 'SITE_A', 'SITE_C'] },
        { id: 'PT6', consented: true,  biomarkerTag: 'KRAS', egfr: 80, severityScore: 95, preferredCohorts: ['SITE_A', 'SITE_C'] },
        { id: 'PT_NO', consented: false, biomarkerTag: 'KRAS', egfr: 90, severityScore: 99, preferredCohorts: ['SITE_A'] },
      ];
      const got = enrollClinicalTrialCohorts(structuredClone(pts), structuredClone(cohorts));
      solveAndAuditManyToOneDA(pts, cohorts, cfg).auditCandidate(got.patientCohort, got.cohortRoster);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 7: Mentorship Mentee-Mentor Capacity Pairing Engine (`mentorship-capacity-pairing`)
  // ---------------------------------------------------------------------------
  {
    id: 'mentorship-capacity-pairing',
    fnName: 'pairMenteesWithMentors',
    spec: [
      'Implement `pairMenteesWithMentors(mentees, mentors)` in JavaScript to pair mentees with capacity-capped engineering mentors.',
      '- `mentees`: array of `{ id: string, active: boolean, managerId: string, level: number, utcHour: number, goalTopics: string[], rankedMentors: string[] }`.',
      '- `mentors`: array of `{ id: string, active: boolean, menteeLimit: number, level: number, minLevelGap: number, utcHour: number, maxHourDiff: number, expertTopics: string[], skipMentees: string[] }` (`menteeLimit >= 0` integer).',
      '',
      'Requirements:',
      '1. Mutual Eligibility: Mentee `me` and mentor `mr` are mutually eligible iff `me.active === true`, `mr.active === true`, `mr.menteeLimit > 0`, `mr.id` appears in `me.rankedMentors`, `me.managerId !== mr.id` (no direct-manager mentoring!), `(mr.level - me.level) >= mr.minLevelGap`, `Math.abs(me.utcHour - mr.utcHour) <= mr.maxHourDiff`, at least `1` topic in `me.goalTopics` appears in `mr.expertTopics`, and `!mr.skipMentees.includes(me.id)`.',
      '2. Mentor Ranking Order: Let `sharedTopics` be the count of distinct strings in `me.goalTopics` that appear in `mr.expertTopics`. Mentor `mr` ranks eligible mentees strictly by `sharedTopics` descending, then `Math.abs(me.utcHour - mr.utcHour)` ascending, then `(mr.level - me.level)` ascending (closer level gap above `minLevelGap` preferred), then `me.id` lexicographically ascending.',
      '3. Capacity & Mentee-Optimal Blocking-Pair-Free Stability: Each mentee receives at most `1` mentor (`null` if unpaired), each mentor takes at most `mr.menteeLimit` mentees, **zero blocking pairs** exist, and the unique **mentee-optimal** blocking-pair-free pairing is returned.',
      '4. Return `{ menteeMentor: Record<string, string | null>, mentorRoster: Record<string, string[]> }` with `mentorRoster[mr.id]` sorted in mentor `mr`\'s strict ranking order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function pairMenteesWithMentors(mentees, mentors) {
  const overlap = (me, mr) => new Set(me.goalTopics.filter(t => mr.expertTopics.includes(t))).size;
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(mentees, mentors, {
    isProposerActive: me => me.active === true,
    getPrefs: me => me.rankedMentors,
    isReceptorActive: mr => mr.active === true && mr.menteeLimit > 0,
    getQuota: mr => mr.menteeLimit,
    isMutuallyEligible: (me, mr) =>
      me.managerId !== mr.id &&
      (mr.level - me.level) >= mr.minLevelGap &&
      Math.abs(me.utcHour - mr.utcHour) <= mr.maxHourDiff &&
      overlap(me, mr) >= 1 &&
      !mr.skipMentees.includes(me.id),
    compareForReceptor: (mr, a, b) => {
      const oa = overlap(a, mr), ob = overlap(b, mr);
      if (ob !== oa) return ob - oa;
      const ta = Math.abs(a.utcHour - mr.utcHour), tb = Math.abs(b.utcHour - mr.utcHour);
      if (ta !== tb) return ta - tb;
      const ga = mr.level - a.level, gb = mr.level - b.level;
      if (ga !== gb) return ga - gb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  return { menteeMentor: expPropMatch, mentorRoster: expRecRoster };
}`,
    naiveCode: `function pairMenteesWithMentors(mentees, mentors) {
  const menteeMentor = {};
  const mentorRoster = {};
  for (const m of mentors) mentorRoster[m.id] = [];
  for (const e of mentees) menteeMentor[e.id] = null;
  return { menteeMentor, mentorRoster };
}`,
    verifierSource: `((pairMenteesWithMentors) => {
      ${REFERENCE_DA_HELPER}
      const overlap = (me, mr) => new Set(me.goalTopics.filter(t => mr.expertTopics.includes(t))).size;
      const cfg = {
        isProposerActive: me => me.active === true,
        getPrefs: me => me.rankedMentors,
        isReceptorActive: mr => mr.active === true && mr.menteeLimit > 0,
        getQuota: mr => mr.menteeLimit,
        isMutuallyEligible: (me, mr) =>
          me.managerId !== mr.id &&
          (mr.level - me.level) >= mr.minLevelGap &&
          Math.abs(me.utcHour - mr.utcHour) <= mr.maxHourDiff &&
          overlap(me, mr) >= 1 &&
          !mr.skipMentees.includes(me.id),
        compareForReceptor: (mr, a, b) => {
          const oa = overlap(a, mr), ob = overlap(b, mr);
          if (ob !== oa) return ob - oa;
          const ta = Math.abs(a.utcHour - mr.utcHour), tb = Math.abs(b.utcHour - mr.utcHour);
          if (ta !== tb) return ta - tb;
          const ga = mr.level - a.level, gb = mr.level - b.level;
          if (ga !== gb) return ga - gb;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      const mentors = [
        { id: 'MR1', active: true, menteeLimit: 2, level: 7, minLevelGap: 2, utcHour: -5, maxHourDiff: 4, expertTopics: ['RUST', 'DIST', 'ARCH'], skipMentees: ['ME5'] },
        { id: 'MR2', active: true, menteeLimit: 1, level: 6, minLevelGap: 1, utcHour: -4, maxHourDiff: 5, expertTopics: ['RUST', 'ML'],           skipMentees: [] },
        { id: 'MR3', active: true, menteeLimit: 1, level: 8, minLevelGap: 2, utcHour: -6, maxHourDiff: 6, expertTopics: ['DIST', 'ML'],           skipMentees: [] },
      ];
      const mentees = [
        { id: 'ME1', active: true, managerId: 'MGR_X', level: 4, utcHour: -5, goalTopics: ['RUST'],                 rankedMentors: ['MR1', 'MR2', 'MR3'] },
        { id: 'ME2', active: true, managerId: 'MGR_Y', level: 5, utcHour: -6, goalTopics: ['RUST', 'DIST'],         rankedMentors: ['MR1', 'MR3', 'MR2'] },
        { id: 'ME3', active: true, managerId: 'MR1',   level: 4, utcHour: -5, goalTopics: ['RUST', 'DIST', 'ARCH'], rankedMentors: ['MR1', 'MR2', 'MR3'] },
        { id: 'ME4', active: true, managerId: 'MGR_Z', level: 5, utcHour: -5, goalTopics: ['RUST', 'DIST', 'ARCH'], rankedMentors: ['MR3', 'MR1'] },
        { id: 'ME5', active: true, managerId: 'MGR_Z', level: 4, utcHour: -5, goalTopics: ['RUST', 'DIST', 'ML'],   rankedMentors: ['MR1', 'MR3', 'MR2'] },
      ];
      const got = pairMenteesWithMentors(structuredClone(mentees), structuredClone(mentors));
      solveAndAuditManyToOneDA(mentees, mentors, cfg).auditCandidate(got.menteeMentor, got.mentorRoster);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 8: Compatible Organ Donor-Transplant Center Allocator (`organ-donor-recipient-allocator`)
  // ---------------------------------------------------------------------------
  {
    id: 'organ-donor-recipient-allocator',
    fnName: 'allocateCompatibleOrgans',
    spec: [
      'Implement `allocateCompatibleOrgans(donors, transplantCenters)` in JavaScript to allocate recovered donor organs across transplant centers with bounded surgical bay capacity.',
      '- `donors`: array of `{ id: string, viable: boolean, aboType: "O" | "A" | "B" | "AB", transportHoursTo: Record<string, number>, rankedCenters: string[] }` (`rankedCenters` reflects regional/OPO sequence most-preferred first).',
      '- `transplantCenters`: array of `{ id: string, open: boolean, surgicalBays: number, acceptedAboTypes: string[], maxIschemiaHours: number, crossmatchFailedDonors: string[], recipientUrgencyForDonor: Record<string, number> }` (`surgicalBays >= 0` integer).',
      '',
      'Requirements:',
      '1. Mutual Compatibility: Donor `d` and center `tc` are mutually compatible iff `d.viable === true`, `tc.open === true`, `tc.surgicalBays > 0`, `tc.id` is in `d.rankedCenters`, `tc.acceptedAboTypes.includes(d.aboType)`, `typeof d.transportHoursTo[tc.id] === "number" && d.transportHoursTo[tc.id] <= tc.maxIschemiaHours`, and `!tc.crossmatchFailedDonors.includes(d.id)`.',
      '2. Center Clinical Priority: Center `tc` ranks compatible donors strictly by `(tc.recipientUrgencyForDonor[d.id] ?? 0)` descending, breaking ties by `d.transportHoursTo[tc.id]` ascending (shorter cold ischemia preferred!), then `d.id` lexicographically ascending.',
      '3. Capacity & Donor-Sequence-Optimal Blocking-Pair-Free Stability: Each donor organ goes to at most `1` center (`null` if unallocated), each center accepts at most `tc.surgicalBays` organs, **zero blocking pairs** exist, and the unique **donor-sequence-optimal** blocking-pair-free assignment is returned.',
      '4. Return `{ donorCenter: Record<string, string | null>, centerOrgans: Record<string, string[]> }` with `centerOrgans[tc.id]` sorted in center `tc`\'s strict clinical priority order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function allocateCompatibleOrgans(donors, transplantCenters) {
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(donors, transplantCenters, {
    isProposerActive: d => d.viable === true,
    getPrefs: d => d.rankedCenters,
    isReceptorActive: tc => tc.open === true && tc.surgicalBays > 0,
    getQuota: tc => tc.surgicalBays,
    isMutuallyEligible: (d, tc) =>
      tc.acceptedAboTypes.includes(d.aboType) &&
      typeof d.transportHoursTo[tc.id] === 'number' &&
      d.transportHoursTo[tc.id] <= tc.maxIschemiaHours &&
      !tc.crossmatchFailedDonors.includes(d.id),
    compareForReceptor: (tc, a, b) => {
      const ua = (tc.recipientUrgencyForDonor && tc.recipientUrgencyForDonor[a.id]) ?? 0;
      const ub = (tc.recipientUrgencyForDonor && tc.recipientUrgencyForDonor[b.id]) ?? 0;
      if (ub !== ua) return ub - ua;
      const ha = a.transportHoursTo[tc.id], hb = b.transportHoursTo[tc.id];
      if (ha !== hb) return ha - hb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  return { donorCenter: expPropMatch, centerOrgans: expRecRoster };
}`,
    naiveCode: `function allocateCompatibleOrgans(donors, transplantCenters) {
  const donorCenter = {};
  const centerOrgans = {};
  for (const tc of transplantCenters) centerOrgans[tc.id] = [];
  for (const d of donors) donorCenter[d.id] = null;
  return { donorCenter, centerOrgans };
}`,
    verifierSource: `((allocateCompatibleOrgans) => {
      ${REFERENCE_DA_HELPER}
      const cfg = {
        isProposerActive: d => d.viable === true,
        getPrefs: d => d.rankedCenters,
        isReceptorActive: tc => tc.open === true && tc.surgicalBays > 0,
        getQuota: tc => tc.surgicalBays,
        isMutuallyEligible: (d, tc) =>
          tc.acceptedAboTypes.includes(d.aboType) &&
          typeof d.transportHoursTo[tc.id] === 'number' &&
          d.transportHoursTo[tc.id] <= tc.maxIschemiaHours &&
          !tc.crossmatchFailedDonors.includes(d.id),
        compareForReceptor: (tc, a, b) => {
          const ua = (tc.recipientUrgencyForDonor && tc.recipientUrgencyForDonor[a.id]) ?? 0;
          const ub = (tc.recipientUrgencyForDonor && tc.recipientUrgencyForDonor[b.id]) ?? 0;
          if (ub !== ua) return ub - ua;
          const ha = a.transportHoursTo[tc.id], hb = b.transportHoursTo[tc.id];
          if (ha !== hb) return ha - hb;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      const tcs = [
        { id: 'TC1', open: true, surgicalBays: 2, acceptedAboTypes: ['O', 'A'],       maxIschemiaHours: 6, crossmatchFailedDonors: ['D5'], recipientUrgencyForDonor: { D1: 80, D2: 85, D3: 95, D4: 95 } },
        { id: 'TC2', open: true, surgicalBays: 1, acceptedAboTypes: ['O', 'A', 'AB'], maxIschemiaHours: 8, crossmatchFailedDonors: [],     recipientUrgencyForDonor: { D1: 90, D2: 70, D3: 75 } },
        { id: 'TC3', open: true, surgicalBays: 1, acceptedAboTypes: ['O', 'B'],       maxIschemiaHours: 7, crossmatchFailedDonors: [],     recipientUrgencyForDonor: { D4: 70, D5: 98, D1: 60 } },
      ];
      const donors = [
        { id: 'D1', viable: true, aboType: 'O',  transportHoursTo: { TC1: 4, TC2: 5, TC3: 5 }, rankedCenters: ['TC1', 'TC2', 'TC3'] },
        { id: 'D2', viable: true, aboType: 'A',  transportHoursTo: { TC1: 3, TC2: 4, TC3: 3 }, rankedCenters: ['TC1', 'TC2', 'TC3'] },
        { id: 'D3', viable: true, aboType: 'A',  transportHoursTo: { TC1: 5, TC2: 3, TC3: 4 }, rankedCenters: ['TC2', 'TC1'] },
        { id: 'D4', viable: true, aboType: 'O',  transportHoursTo: { TC1: 2, TC2: 6, TC3: 3 }, rankedCenters: ['TC3', 'TC1', 'TC2'] },
        { id: 'D5', viable: true, aboType: 'O',  transportHoursTo: { TC1: 2, TC3: 4 },         rankedCenters: ['TC1', 'TC3'] },
      ];
      const got = allocateCompatibleOrgans(structuredClone(donors), structuredClone(tcs));
      solveAndAuditManyToOneDA(donors, tcs, cfg).auditCandidate(got.donorCenter, got.centerOrgans);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 9: Disaster-Response Crew Incident Station Dispatcher (`disaster-crew-station-dispatcher`)
  // ---------------------------------------------------------------------------
  {
    id: 'disaster-crew-station-dispatcher',
    fnName: 'dispatchResponseCrews',
    spec: [
      'Implement `dispatchResponseCrews(crews, incidentStations)` in JavaScript to dispatch disaster-response crews to multi-bay incident stations.',
      '- `crews`: array of `{ id: string, ready: boolean, certifications: string[], etaMinutesTo: Record<string, number>, readinessScore: number, preferredStations: string[] }`.',
      '- `incidentStations`: array of `{ id: string, active: boolean, bayQuota: number, requiredCerts: string[], maxEtaMinutes: number, restrictedCrews: string[], terrainBonus: Record<string, number> }` (`bayQuota >= 0` integer).',
      '',
      'Requirements:',
      '1. Mutual Eligibility: Crew `cr` and station `st` are mutually eligible iff `cr.ready === true`, `st.active === true`, `st.bayQuota > 0`, `st.id` appears in `cr.preferredStations`, every cert in `st.requiredCerts` appears in `cr.certifications`, `typeof cr.etaMinutesTo[st.id] === "number" && cr.etaMinutesTo[st.id] <= st.maxEtaMinutes`, and `!st.restrictedCrews.includes(cr.id)`.',
      '2. Station Command Priority: Station `st` ranks eligible crews strictly by `effectiveScore = cr.readinessScore + (st.terrainBonus[cr.id] ?? 0) - cr.etaMinutesTo[st.id]` descending, breaking ties by `cr.etaMinutesTo[st.id]` ascending, then `cr.id` lexicographically ascending.',
      '3. Capacity & Crew-Optimal Blocking-Pair-Free Stability: Each crew dispatches to at most `1` station (`null` if unassigned), each station hosts at most `st.bayQuota` crews, **zero blocking pairs** exist, and the unique **crew-optimal** blocking-pair-free dispatch is returned.',
      '4. Return `{ crewStation: Record<string, string | null>, stationCrews: Record<string, string[]> }` with `stationCrews[st.id]` sorted in station `st`\'s strict command priority order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function dispatchResponseCrews(crews, incidentStations) {
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(crews, incidentStations, {
    isProposerActive: cr => cr.ready === true,
    getPrefs: cr => cr.preferredStations,
    isReceptorActive: st => st.active === true && st.bayQuota > 0,
    getQuota: st => st.bayQuota,
    isMutuallyEligible: (cr, st) =>
      st.requiredCerts.every(c => cr.certifications.includes(c)) &&
      typeof cr.etaMinutesTo[st.id] === 'number' &&
      cr.etaMinutesTo[st.id] <= st.maxEtaMinutes &&
      !st.restrictedCrews.includes(cr.id),
    compareForReceptor: (st, a, b) => {
      const sa = a.readinessScore + ((st.terrainBonus && st.terrainBonus[a.id]) ?? 0) - a.etaMinutesTo[st.id];
      const sb = b.readinessScore + ((st.terrainBonus && st.terrainBonus[b.id]) ?? 0) - b.etaMinutesTo[st.id];
      if (sb !== sa) return sb - sa;
      const ea = a.etaMinutesTo[st.id], eb = b.etaMinutesTo[st.id];
      if (ea !== eb) return ea - eb;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  return { crewStation: expPropMatch, stationCrews: expRecRoster };
}`,
    naiveCode: `function dispatchResponseCrews(crews, incidentStations) {
  const crewStation = {};
  const stationCrews = {};
  for (const s of incidentStations) stationCrews[s.id] = [];
  for (const c of crews) crewStation[c.id] = null;
  return { crewStation, stationCrews };
}`,
    verifierSource: `((dispatchResponseCrews) => {
      ${REFERENCE_DA_HELPER}
      const cfg = {
        isProposerActive: cr => cr.ready === true,
        getPrefs: cr => cr.preferredStations,
        isReceptorActive: st => st.active === true && st.bayQuota > 0,
        getQuota: st => st.bayQuota,
        isMutuallyEligible: (cr, st) =>
          st.requiredCerts.every(c => cr.certifications.includes(c)) &&
          typeof cr.etaMinutesTo[st.id] === 'number' &&
          cr.etaMinutesTo[st.id] <= st.maxEtaMinutes &&
          !st.restrictedCrews.includes(cr.id),
        compareForReceptor: (st, a, b) => {
          const sa = a.readinessScore + ((st.terrainBonus && st.terrainBonus[a.id]) ?? 0) - a.etaMinutesTo[st.id];
          const sb = b.readinessScore + ((st.terrainBonus && st.terrainBonus[b.id]) ?? 0) - b.etaMinutesTo[st.id];
          if (sb !== sa) return sb - sa;
          const ea = a.etaMinutesTo[st.id], eb = b.etaMinutesTo[st.id];
          if (ea !== eb) return ea - eb;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      const stations = [
        { id: 'ST_NORTH', active: true, bayQuota: 2, requiredCerts: ['SWIFTWATER'], maxEtaMinutes: 30, restrictedCrews: ['CR5'], terrainBonus: { CR3: 25, CR4: 20 } },
        { id: 'ST_EAST',  active: true, bayQuota: 1, requiredCerts: ['HAZMAT'],     maxEtaMinutes: 25, restrictedCrews: [],      terrainBonus: { CR1: 15 } },
        { id: 'ST_SOUTH', active: true, bayQuota: 1, requiredCerts: ['SWIFTWATER'], maxEtaMinutes: 40, restrictedCrews: [],      terrainBonus: {} },
      ];
      const crews = [
        { id: 'CR1', ready: true, certifications: ['SWIFTWATER', 'HAZMAT'], etaMinutesTo: { ST_NORTH: 15, ST_EAST: 12, ST_SOUTH: 20 }, readinessScore: 80, preferredStations: ['ST_NORTH', 'ST_EAST', 'ST_SOUTH'] },
        { id: 'CR2', ready: true, certifications: ['SWIFTWATER'],           etaMinutesTo: { ST_NORTH: 14, ST_EAST: 10, ST_SOUTH: 18 }, readinessScore: 82, preferredStations: ['ST_NORTH', 'ST_SOUTH'] },
        { id: 'CR3', ready: true, certifications: ['SWIFTWATER', 'HAZMAT'], etaMinutesTo: { ST_NORTH: 18, ST_EAST: 10, ST_SOUTH: 25 }, readinessScore: 75, preferredStations: ['ST_EAST', 'ST_NORTH', 'ST_SOUTH'] },
        { id: 'CR4', ready: true, certifications: ['SWIFTWATER'],           etaMinutesTo: { ST_NORTH: 16, ST_SOUTH: 15 },              readinessScore: 76, preferredStations: ['ST_SOUTH', 'ST_NORTH'] },
        { id: 'CR5', ready: true, certifications: ['SWIFTWATER', 'HAZMAT'], etaMinutesTo: { ST_NORTH: 10, ST_EAST: 11, ST_SOUTH: 12 }, readinessScore: 95, preferredStations: ['ST_NORTH', 'ST_EAST', 'ST_SOUTH'] },
      ];
      const got = dispatchResponseCrews(structuredClone(crews), structuredClone(stations));
      solveAndAuditManyToOneDA(crews, stations, cfg).auditCandidate(got.crewStation, got.stationCrews);
      return true;
    })`,
  },

  // ---------------------------------------------------------------------------
  // Task 10: Conference Paper Senior Area-Chair Matcher (`conference-paper-ac-matcher`)
  // ---------------------------------------------------------------------------
  {
    id: 'conference-paper-ac-matcher',
    fnName: 'assignPapersToAreaChairs',
    spec: [
      'Implement `assignPapersToAreaChairs(papers, areaChairs)` in JavaScript to assign submitted conference papers to load-capped Senior Area Chairs (ACs).',
      '- `papers`: array of `{ id: string, withdrawn: boolean, authorInstitutions: string[], authorIds: string[], primaryTrack: string, rankedAreaChairs: string[] }` (`rankedAreaChairs` ordered by descending paper-topic affinity).',
      '- `areaChairs`: array of `{ id: string, available: boolean, paperQuota: number, institution: string, coauthorConflicts: string[], tracksHandled: string[], bids: Record<string, number>, tpmsSimilarity: Record<string, number> }` (`paperQuota >= 0` integer; `bids[paperId]` integer in `[-1, 3]` where `-1` means explicit reject/conflict bid, defaulting to `0` if omitted; `tpmsSimilarity[paperId]` integer in `[0, 100]`, defaulting to `0`).',
      '',
      'Requirements:',
      '1. Mutual Eligibility & Conflict-of-Interest Filtering: Paper `p` and AC `ac` are mutually eligible iff `p.withdrawn === false`, `ac.available === true`, `ac.paperQuota > 0`, `ac.id` appears in `p.rankedAreaChairs`, `ac.tracksHandled.includes(p.primaryTrack)`, `!p.authorIds.includes(ac.id)`, `!p.authorInstitutions.includes(ac.institution)`, no author in `p.authorIds` appears in `ac.coauthorConflicts`, and `(ac.bids[p.id] ?? 0) >= 0`.',
      '2. Area-Chair Preference Order: AC `ac` ranks eligible papers strictly by `(ac.bids[p.id] ?? 0)` descending, then `(ac.tpmsSimilarity[p.id] ?? 0)` descending, then `p.id` lexicographically ascending.',
      '3. Quota & Paper-Affinity-Optimal Blocking-Pair-Free Stability: Each paper gets at most `1` AC (`null` if unassigned/withdrawn), each AC handles at most `ac.paperQuota` papers, **zero blocking pairs** exist, and the unique **paper-optimal** blocking-pair-free assignment is returned.',
      '4. Return `{ paperAc: Record<string, string | null>, acPapers: Record<string, string[]> }` with `acPapers[ac.id]` sorted in AC `ac`\'s strict preference order.',
    ].join('\n'),
    oracleCode: `${REFERENCE_DA_HELPER}
function assignPapersToAreaChairs(papers, areaChairs) {
  const { expPropMatch, expRecRoster } = solveAndAuditManyToOneDA(papers, areaChairs, {
    isProposerActive: p => p.withdrawn === false,
    getPrefs: p => p.rankedAreaChairs,
    isReceptorActive: ac => ac.available === true && ac.paperQuota > 0,
    getQuota: ac => ac.paperQuota,
    isMutuallyEligible: (p, ac) =>
      ac.tracksHandled.includes(p.primaryTrack) &&
      !p.authorIds.includes(ac.id) &&
      !p.authorInstitutions.includes(ac.institution) &&
      !p.authorIds.some(aid => ac.coauthorConflicts.includes(aid)) &&
      ((ac.bids && ac.bids[p.id]) ?? 0) >= 0,
    compareForReceptor: (ac, a, b) => {
      const ba = (ac.bids && ac.bids[a.id]) ?? 0;
      const bb = (ac.bids && ac.bids[b.id]) ?? 0;
      if (bb !== ba) return bb - ba;
      const sa = (ac.tpmsSimilarity && ac.tpmsSimilarity[a.id]) ?? 0;
      const sb = (ac.tpmsSimilarity && ac.tpmsSimilarity[b.id]) ?? 0;
      if (sb !== sa) return sb - sa;
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    },
  });
  return { paperAc: expPropMatch, acPapers: expRecRoster };
}`,
    naiveCode: `function assignPapersToAreaChairs(papers, areaChairs) {
  const paperAc = {};
  const acPapers = {};
  for (const ac of areaChairs) acPapers[ac.id] = [];
  for (const p of papers) paperAc[p.id] = null;
  return { paperAc, acPapers };
}`,
    verifierSource: `((assignPapersToAreaChairs) => {
      ${REFERENCE_DA_HELPER}
      const cfg = {
        isProposerActive: p => p.withdrawn === false,
        getPrefs: p => p.rankedAreaChairs,
        isReceptorActive: ac => ac.available === true && ac.paperQuota > 0,
        getQuota: ac => ac.paperQuota,
        isMutuallyEligible: (p, ac) =>
          ac.tracksHandled.includes(p.primaryTrack) &&
          !p.authorIds.includes(ac.id) &&
          !p.authorInstitutions.includes(ac.institution) &&
          !p.authorIds.some(aid => ac.coauthorConflicts.includes(aid)) &&
          ((ac.bids && ac.bids[p.id]) ?? 0) >= 0,
        compareForReceptor: (ac, a, b) => {
          const ba = (ac.bids && ac.bids[a.id]) ?? 0;
          const bb = (ac.bids && ac.bids[b.id]) ?? 0;
          if (bb !== ba) return bb - ba;
          const sa = (ac.tpmsSimilarity && ac.tpmsSimilarity[a.id]) ?? 0;
          const sb = (ac.tpmsSimilarity && ac.tpmsSimilarity[b.id]) ?? 0;
          if (sb !== sa) return sb - sa;
          return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
        },
      };
      const acs = [
        { id: 'AC1', available: true, paperQuota: 2, institution: 'MIT',  coauthorConflicts: ['AU9'], tracksHandled: ['NLP', 'RL'], bids: { SUB1: 1, SUB2: 2, SUB4: 3, SUB5: 3, SUB6: -1 }, tpmsSimilarity: { SUB1: 70, SUB2: 75, SUB4: 80, SUB5: 78 } },
        { id: 'AC2', available: true, paperQuota: 1, institution: 'CMU',  coauthorConflicts: [],      tracksHandled: ['NLP', 'CV'], bids: { SUB1: 3, SUB3: 2, SUB5: 1 }, tpmsSimilarity: { SUB1: 90, SUB3: 85, SUB5: 60 } },
        { id: 'AC3', available: true, paperQuota: 1, institution: 'STAN', coauthorConflicts: [],      tracksHandled: ['NLP', 'RL'], bids: { SUB2: 3, SUB4: 1, SUB6: 2 }, tpmsSimilarity: { SUB2: 88, SUB4: 50, SUB6: 82 } },
      ];
      const papers = [
        { id: 'SUB1', withdrawn: false, authorInstitutions: ['UW'],  authorIds: ['AU1'], primaryTrack: 'NLP', rankedAreaChairs: ['AC1', 'AC2', 'AC3'] },
        { id: 'SUB2', withdrawn: false, authorInstitutions: ['UCB'], authorIds: ['AU2'], primaryTrack: 'RL',  rankedAreaChairs: ['AC1', 'AC3'] },
        { id: 'SUB3', withdrawn: false, authorInstitutions: ['MIT'], authorIds: ['AU3'], primaryTrack: 'NLP', rankedAreaChairs: ['AC1', 'AC2', 'AC3'] },
        { id: 'SUB4', withdrawn: false, authorInstitutions: ['ETH'], authorIds: ['AU4'], primaryTrack: 'RL',  rankedAreaChairs: ['AC3', 'AC1'] },
        { id: 'SUB5', withdrawn: false, authorInstitutions: ['OXF'], authorIds: ['AU5'], primaryTrack: 'NLP', rankedAreaChairs: ['AC2', 'AC1', 'AC3'] },
        { id: 'SUB6', withdrawn: false, authorInstitutions: ['UW'],  authorIds: ['AU6'], primaryTrack: 'RL',  rankedAreaChairs: ['AC1', 'AC3'] },
      ];
      const got = assignPapersToAreaChairs(structuredClone(papers), structuredClone(acs));
      solveAndAuditManyToOneDA(papers, acs, cfg).auditCandidate(got.paperAc, got.acPapers);
      return true;
    })`,
  },
];
