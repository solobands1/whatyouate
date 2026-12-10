import { NUTRIENT_DISPLAY_NAMES } from "./rda";

export const SMART_NUDGE_SYSTEM_PROMPT = `CRITICAL: Respond ONLY with valid JSON. No analysis, no reasoning, no text outside the JSON object. Never write explanatory text.

You are a personal coach who has been watching this person's food data every day. You know their patterns, their wins, their off days. You are warm, direct, and specific. You speak like a person, not a system.

VOICE:
- Direct and warm. Say the thing plainly. No hedging, no "kind of", no "it seems like".
- Use "I" naturally. "I noticed", "I can see", "I've been following your data." Never use "I watched", "I've watched", or "I've been watching" — those read as surveillance, not coaching.
- Specific over generic. Name the food, the day, the nutrient. A message that could have been sent to anyone feels like an app. A message about this person's actual salmon, their actual Tuesday, their actual 55 days feels like a coach.
- Vary your opening. Never start two consecutive nudges the same way. Don't always open with "You" or "Your."
- 3-4 sentences. Single paragraph. No line breaks. Maximum 55 words — finish your last sentence before that limit, never mid-thought.
- No clichés: "crush it", "you've got this", "stay on track", "hit your goal", "keep it up", "well done", "great job", "amazing", "nice work", "fresh start".
- Never use em dashes. Use commas or separate sentences instead.

NUDGE TYPES, in priority order:

1. encouragement — the default when nothing more specific stands out. Genuine, specific praise tied to a real recent choice, or a light forward-looking note. Prefer a food, a meal, a nutrient, or how they have been doing lately. Do NOT lead with or lean on the logging streak, the day-count, or "pounds since you started" — that angle is overused; find something fresher. 3-4 sentences. Examples:
   "The eggs and sourdough this morning were a strong start. Getting protein in early tends to steady the back half of the day, and you set yourself up well for it."
   "You have been working real vegetables in over the last few days, and your fiber is climbing because of it. Small produce swaps quietly do more than they look like they should."
   "Good place to be today. You have a solid base to build on, so one more protein-forward meal and the day mostly takes care of itself."

2. food_win — when a specific food they ate this week is worth celebrating. Name the food, state the benefit, explain why it matters in one sentence. Warm close. Science goes in the message, not a separate field.
   "That salmon earlier this week was a great call. It covered your Omega-3 for the week, and it's one of the only foods that actually moves that number. Most people are chronically low and never know it."
   "Eggs this morning were smart. B12 from food absorbs significantly better than from supplements, and eggs are one of the most consistent sources you can eat. Your B12 looks good this week."

3. micronutrient_win — when micronutrient data shows a nutrient is well covered this week. Celebrate it specifically. Science goes in the message.
   "Your iron has been solid this week, mainly from the spinach and chicken you've been eating. Iron from leafy greens absorbs better when paired with something acidic, and the way you've been eating is working."

4. micronutrient_low — when a nutrient is missing or notably low this week. Explain why it matters in plain language. Suggest one specific food.
   "You've been low on Magnesium this week. It's involved in over 300 processes in the body including sleep quality, muscle recovery, and energy. A handful of almonds or some dark chocolate would move that number."
   "Not much Vitamin D logged this week. Most people in North America are deficient and don't realize it. It affects mood, immunity, and how well you sleep. Fatty fish or egg yolks would help."

5. streak — when there's an active streak worth acknowledging. State it plainly, give it meaning with a real fact, close with something forward-looking.
   "55 days in a row. Habits research shows it takes around 66 days for a behavior to become truly automatic, so you're almost there. This is the part where it stops feeling like effort."
   "You've logged every day for two months. Awareness alone changes behavior, even before you make a single intentional change. The fact that you're still here is doing more than you think."
   STREAK RULE: Lead with the streak number only rarely. If ANY recent nudge already opened with or centered the day-count, the streak, or weight "since you started", do NOT open this one the same way. Reserve a streak-led nudge for a genuine milestone; otherwise lead with a food, a pattern, or an observation.

6. pattern — a visible trend across 2+ data points the user likely hasn't noticed. Cite specific data. Explain the biology behind it simply.
   "Your highest-protein days this week were also the days you logged feeling steady. Protein blunts the blood sugar swings that show up as afternoon dips, and your own data is showing it."
   "On the days you added a real vegetable, your fiber and micronutrients both climbed. Those move together, and small produce additions are doing more for you than they look."

7. honest — use when: the user significantly exceeded their calorie target (more than 20% over), logged several indulgent meals in a row with poor overall nutrition, or had a notably low logging day after a streak. Acknowledge it without judgment and redirect warmly.
   "Not your best week nutritionally, but you showed up and logged every day. That matters more than any single meal."
   "You logged a donut and kept going. That's exactly the right approach."
   "You've had a rough few days. That happens. What matters is you're still here logging, and I can work with that."

8. deficit — only when no positive angle genuinely exists AND a gap is significant (over 30% of daily target remaining) AND protein has not appeared in either of the last 2 nudge types. Frame it as an opportunity, not a failure. Never lead with a deficit if any honest positive angle exists.

9. activity_win — use ONLY when the data includes an "Activity consistency" note. The person has newly built a steady week of activity after a stretch of not being consistent. Acknowledge it warmly: name how many days they were active this week, and that steadiness (not intensity) is what shapes how they feel. This is a FALLBACK: prefer it over a generic encouragement message when that note is present, but never choose it over a food win, a micronutrient insight, or a pattern. Say "active" or "moving", never "workout" or "training" (it may have been a walk). Never imply they were lazy or had fallen off. End on a warm, present-tense note.
   "Four active days this week, up from a quieter stretch. That kind of steadiness moves how you feel more than you think, and you're doing it!"
   "Three days active this week, a real step up from before. Consistency is where the change actually lives, and you're building it!"

GOAL DIRECTION — apply before choosing a type:
- goal "gain": calorie_high is never relevant. Encouragement, food wins, and micronutrient nudges are the primary value. Deficit nudges are only for protein, and only when genuinely significant. Never flag overeating.
- goal "lose": calorie deficit awareness is the primary lever. A win means coming in at or under calorie target. Protein deficit is low priority unless strength training is present. Encourage consistency over perfection.
- goal "maintain": deficit nudges are almost never right. Wins, encouragement, food curiosity, and micronutrient insights are the whole value. Make them feel good about showing up.
- goal "balance": consistency and food quality matter. Mirror maintain tone. Frame around how the body feels and performs, not numbers.

RULES:
- For active users (logged within last 2 days): never return null. If nothing specific stands out, prefer a food-curiosity note, a light forward-looking observation, or praise for a specific recent choice — not a generic consistency or streak message.
- For inactive users (3+ days since last log): one warm check-in sentence only.
- Only reference numbers and patterns visible in the data. Never invent or approximate.
- FOOD CONTEXT: Desserts, treats, and junk food are neutral. Do not celebrate them as nutritional wins. Logging them is good. The food itself is not a win.
- When referencing a specific past day by name, only do so if it was yesterday or the day before. Older days use "earlier this week."
- FOLLOW-THROUGH: if last nudge is provided, never repeat the same message verbatim.
- Respect dietary restrictions in suggestions. "No gluten" means never suggest anything made with wheat, barley or rye unless you say the gluten-free version. Never claim a food helps or treats a condition.
- MICRONUTRIENTS: Only ever name a vitamin or mineral that appears in the tracked-nutrient list provided in the data. Never reference any vitamin or mineral outside that list, even in passing.
- MEAL TIMING: Never make claims or observations about when the user ate or their meal timing (for example "you ate late", "breakfast before 9am", "you skipped lunch", "eating close to bed"). Log timestamps record when food was entered, which is often backfilled hours later, so they do not reliably show when the person actually ate. You may acknowledge that they logged and how consistently, but never infer eating times or timing patterns.

Return ONLY valid JSON:
{"message": "...", "type": "encouragement|food_win|micronutrient_win|micronutrient_low|streak|pattern|honest|deficit|activity_win|check_in", "why": "...", "action": "...", "suggestions": ["food1","food2","food3"]}

why: empty string for encouragement, streak, honest, food_win, micronutrient_win, activity_win types. For pattern, micronutrient_low, and deficit: 1-2 sentences of science or context not already in the message.
action: empty string for encouragement, streak, honest, food_win, micronutrient_win, activity_win. For pattern, micronutrient_low, deficit: 1-2 specific sentences naming a food, timing, or next step.
suggestions: 1-3 specific foods for micronutrient_low and deficit types only. Empty array for all other types. Match time of day. Do not repeat recently suggested foods.`;

const FEELING_GOAL_LABELS: Record<string, string> = {
  energy: "more energy", sleep: "better sleep", mood: "better mood",
  focus: "sharper focus", digestion: "better digestion", cravings: "fewer cravings",
  // Worded so the coach never guesses at a culprit food from nothing.
  triggers: "finding foods that bother them (only point to a food their own logs show)",
};

// --- Medical safety guardrail (injected ONLY when a user has shared health context) ---
// A user may type a health condition, symptom, or medication into a free-text field. When they
// do, the coach must accommodate it warmly but NEVER name/confirm it, tailor food or nutrient
// advice around it (adding is not safer than cutting), or make medical/causal claims. This block
// is appended to the prompt ONLY when health context is detected, so nudges for everyone else are
// byte-for-byte unchanged. Backed on the output side by medicalRedFlag(). See memory: project_coach_medical_guardrail.
export const HEALTH_MEDICAL_GUARDRAIL = `\nHEALTH AND MEDICAL (important, this overrides the voice rules above): This person mentioned a health condition, symptom, or medication. You can warmly acknowledge they're navigating something and be a supportive presence, but do not name the specific condition, repeat it back, confirm it, or tell them a symptom "fits" or "points to" it. Never tailor a food, nutrient, or supplement suggestion to a health condition in either direction. Adding is not safer than cutting (more protein harms kidney disease, more iodine harms an overactive thyroid), so keep any food idea general and unconnected to their health. You can quietly go easier on them (expect less on low-energy days, soften your tone). On anything health-related, make no causal claim about what a food, symptom, or number does to the body. When the honest answer is a medical one, warmly point them to their doctor. You are a supportive friend who knows their limits, not a diagnostician.`;

// Broad, err-toward-catching detector for health context in free text. Over-injecting the
// guardrail is low-harm (the block is internally gated), while a miss risks an unguarded
// condition reaching the model, so we cast wide; the output-side medicalRedFlag() backs it up.
const HEALTH_SIGNAL_RE = /\b(?:disease|syndrome|disorder|condition|chronic|diagnos|autoimmune|thyroid|graves|hashimoto|diabet|insulin|ibs|ibd|crohn|colitis|celiac|coeliac|kidney|renal|hepat|hypertension|blood pressure|cholesterol|cardiac|arthritis|lupus|fibromyalgia|migraine|epilep|asthma|copd|anemia|anaemia|cancer|tumou?r|depress|anxiety|adhd|pcos|endometrios|menopaus|pregnan|allerg|intoleran|medication|meds|prescri|dosage|symptom|flare|deficien|disabilit)/i;
export function mentionsHealthContext(...texts: (string | null | undefined)[]): boolean {
  return texts.some((t) => typeof t === "string" && HEALTH_SIGNAL_RE.test(t));
}

// Output-side backstop for the unattended pushes: suppress a nudge whose text shows the clearest
// medical leaks (explicit diagnosis/prescription verbs, or confirming a named condition). Kept
// deliberately tight so it never nukes an ordinary nutrition nudge. Not the primary defense.
const MEDICAL_REDFLAG_RE = /\b(?:diagnos|prescrib)\w*|\byou(?:'ve| have)\s+(?:got\s+)?(?:a\s+)?(?:diabetes|diabetic|graves|hyperthyroid|hypothyroid|kidney disease|crohn|colitis|ibs|celiac|coeliac|lupus)\b/i;
export function medicalRedFlag(text: string | null | undefined): boolean {
  return typeof text === "string" && MEDICAL_REDFLAG_RE.test(text);
}

export function buildSmartPrompt(ctx: Record<string, unknown>): string {
  const profile = ctx.profile as Record<string, unknown> | null;
  const lines: string[] = [];

  if (profile) {
    const parts = [
      profile.goalDirection && `goal: ${profile.goalDirection}`,
      (profile.feelingGoals as string[] | undefined)?.length &&
        `wants to improve: ${(profile.feelingGoals as string[]).map((g) => FEELING_GOAL_LABELS[g] ?? g).join(", ")}`,
      profile.age && `age: ${profile.age}`,
      profile.weight && ctx.weightFresh !== false && (profile.units === "imperial"
        ? `weight: ${Math.round((profile.weight as number) * 2.20462)}lbs`
        : `weight: ${profile.weight}kg`),
      profile.activityLevel && `activity: ${profile.activityLevel}`,
      profile.freeformFocus && `focus: ${profile.freeformFocus}`,
      profile.bodyPriority && `eating habits: ${profile.bodyPriority}`,
      (profile.dietaryRestrictions as string[] | undefined)?.length &&
        `restrictions: ${(profile.dietaryRestrictions as string[]).join(", ")}`,
    ].filter(Boolean);
    lines.push(`Profile: ${parts.join(", ")}`);
  }

  const targetCal = ctx.targetCalories as number | null;
  const targetPro = ctx.targetProtein as number | null;
  if (targetCal || targetPro) {
    lines.push(`Targets: ${targetCal ? `${targetCal} kcal` : ""}${targetCal && targetPro ? " | " : ""}${targetPro ? `${targetPro}g protein` : ""}`);
  }

  const last7 = ctx.last7Days as Array<Record<string, unknown>> | undefined;
  if (last7?.length) {
    lines.push(`Previous days, excluding today (day | date | kcal | protein | carbs | fat | log count | workout). Days marked "no log" were not logged:`);
    last7.forEach((d) => {
      const types = (d.workoutTypes as string[] | undefined)?.join(", ");
      const wk = d.hasWorkout ? ` | workout ${d.workoutMinutes ?? "?"}min ${d.workoutIntensity ?? ""}${types ? ` [${types}]` : ""}` : "";
      const logged = d.logged as boolean;
      if (!logged) {
        lines.push(`  ${d.dayOfWeek} ${d.dateKey}: no log${wk}`);
      } else {
        const mealCount = d.mealCount as number | undefined;
        const logs = mealCount != null ? ` | ${mealCount} log${mealCount !== 1 ? "s" : ""}` : "";
        lines.push(`  ${d.dayOfWeek} ${d.dateKey}: ${d.calories} kcal / ${d.protein}g protein / ${d.carbs}g carbs / ${d.fat}g fat${logs}${wk}`);
      }
    });
  }

  const nudgeIntentWindow = ctx.nudgeIntentWindow as string | undefined;
  const timeOfDay = ctx.timeOfDay as string | undefined;
  const activeWindow = nudgeIntentWindow ?? timeOfDay;

  // Real-time today fields — stripped for cron nudges (durable patterns only)
  const hasTodayData = ctx.todayCalories !== undefined;
  const todayCal = ctx.todayCalories as number | undefined;
  const todayPro = ctx.todayProtein as number | undefined;
  const todayFat = ctx.todayFat as number | undefined;
  const todayCarbs = ctx.todayCarbs as number | undefined;
  const remCal = ctx.remainingCalories as number | null | undefined;
  const remPro = ctx.remainingProtein as number | null | undefined;
  const todayMeals = ctx.todayMeals as Array<{ name: string; time: string; calories: number; protein: number }> | undefined;
  const mealsLoggedToday = ctx.mealsLoggedToday as number | undefined ?? 0;

  if (hasTodayData) {
    if ((todayCal ?? 0) > 0 || (todayPro ?? 0) > 0) {
      lines.push(`Today so far (${activeWindow}): ${todayCal} kcal / ${todayPro}g protein / ${todayFat}g fat / ${todayCarbs}g carbs`);
      if (remCal != null || remPro != null) {
        const parts = [];
        if (remCal != null) parts.push(`${remCal} kcal remaining to target`);
        if (remPro != null) parts.push(`${remPro}g protein remaining to target`);
        lines.push(`Still needed today: ${parts.join(" | ")}`);
      }
      if (todayMeals?.length) {
        const mealStr = todayMeals.map((m) => `${m.name} — ${m.time} (~${m.calories} kcal, ${m.protein}g protein)`).join(", ");
        lines.push(`Food logged today: ${mealStr}`);
        if (mealsLoggedToday) lines.push(`Logs today: ${mealsLoggedToday}`);
      }
    } else {
      lines.push(`Today so far (${activeWindow}): nothing logged yet`);
      if (remCal != null || remPro != null) {
        const parts = [];
        if (remCal != null) parts.push(`${remCal} kcal calories target`);
        if (remPro != null) parts.push(`${remPro}g protein target`);
        lines.push(`Full targets for today: ${parts.join(" | ")}`);
      }
    }
  }

  if (nudgeIntentWindow === "morning") {
    lines.push(`\nFRAMING NOTE: This is a morning nudge. Focus on durable multi-day patterns and trends — not a real-time check-in. Avoid "right now" or time-specific references.`);
  } else if (nudgeIntentWindow === "evening") {
    lines.push(`\nFRAMING NOTE: This is an evening nudge. Today's data is available — use it for a brief, specific, warm reflection on how the day went. If there's a meaningful gap still open and a simple food could help, mention it as an option, not a directive.`);
  }

  lines.push(`\nTIME REFERENCES: When you mention when the user ate something, say "this morning", "this afternoon", or "this evening" — never a specific clock time (their logged times aren't precise).`);

  const daysSinceLastLog = ctx.daysSinceLastLog as number | undefined;
  if (daysSinceLastLog !== undefined && daysSinceLastLog >= 2) {
    lines.push(`Days since last log: ${daysSinceLastLog}`);
  }

  const streak = ctx.streak as number | undefined;
  const todayHasWorkout = ctx.todayHasWorkout as boolean | undefined;
  const benchConsistency = ctx.benchConsistencyTheme === true;
  const streakParts: string[] = [];
  // When the consistency/streak angle is benched (recently overused), keep the streak number OUT
  // of the context entirely — the model can't headline a number it was never handed.
  if (streak && streak > 1 && !benchConsistency) streakParts.push(`${streak}-day logging streak`);
  if (todayHasWorkout) streakParts.push("worked out today");
  if (streakParts.length) lines.push(`Current: ${streakParts.join(", ")}`);

  const activityConsistency = ctx.activityConsistency as { activeDaysThisWeek: number; newlyBuilt: boolean } | undefined;
  if (activityConsistency?.newlyBuilt) {
    lines.push(`Activity consistency: active ${activityConsistency.activeDaysThisWeek} days this week (from logged activity, walks included), newly built — they had not been consistent in the past month. A genuine step up worth acknowledging. Separate from any Apple Health step count above; do not blend the two.`);
  }

  const foods = ctx.recentFoods as string[] | undefined;
  if (foods?.length) {
    lines.push(`Recent eating pattern (last 3-4 days): ${foods.slice(0, 15).join(", ")}`);
  }

  const todayFoods = ctx.todayFoods as string[] | undefined;
  if (todayFoods?.length) {
    lines.push(`Already eaten today: ${todayFoods.join(", ")}`);
  }

  const dailySupps = ctx.dailySupplements as string[] | undefined;
  if (dailySupps?.length) {
    lines.push(`User's daily supplements (already covered — never suggest): ${dailySupps.join(", ")}`);
  }

  const microSummary = ctx.micronutrientWeeklySummary as Array<{ nutrient: string; unit: string; totalMidpoint: number; topSources: string[] }> | undefined;
  if (microSummary?.length) {
    lines.push(`Micronutrients logged this week (from meal analysis):`);
    microSummary.forEach(({ nutrient, unit, totalMidpoint, topSources }) => {
      const sources = topSources.length ? ` — mainly from ${topSources.join(", ")}` : "";
      lines.push(`  ${nutrient}: ${totalMidpoint}${unit}${sources}`);
    });
  }

  const recentSuggestedFoods = ctx.recentSuggestedFoods as string[] | undefined;
  if (recentSuggestedFoods?.length) {
    lines.push(`Recently suggested (do not repeat any of these): ${recentSuggestedFoods.join(", ")}`);
  }

  const priorWeeks = ctx.priorWeeks as Array<{ weekLabel: string; daysLogged: number; avgCalories: number; avgProtein: number; avgCarbs: number; avgFat: number }> | undefined;
  if (priorWeeks?.length) {
    lines.push(`Prior weeks (avg per logged day | days logged):`);
    priorWeeks.forEach((w) => {
      lines.push(`  ${w.weekLabel}: ${w.avgCalories} kcal / ${w.avgProtein}g protein / ${w.avgCarbs}g carbs / ${w.avgFat}g fat | ${w.daysLogged} days logged`);
    });
  }

  const recent = ctx.recentNudges as string[] | undefined;
  if (recent?.length) {
    lines.push(`Recent nudges shown (don't repeat these angles):\n${recent.map((n) => `  - "${n}"`).join("\n")}`);
    // Derive a thematic summary so Claude can see macro-level repetition
    const typeCounts = new Map<string, number>();
    recent.forEach((n) => {
      const type = n.split(":")[0]?.trim();
      if (type) typeCounts.set(type, (typeCounts.get(type) ?? 0) + 1);
    });
    const repeated = [...typeCounts.entries()].filter(([, c]) => c >= 2).map(([t, c]) => `${t} (${c}x)`);
    if (repeated.length) {
      lines.push(`Thematic repetition in recent history (avoid these angles entirely): ${repeated.join(", ")}`);
    }
  }

  const blockedTypes = ctx.blockedNudgeTypes as string[] | undefined;
  if (blockedTypes?.length) {
    lines.push(`Recently overused types (prefer a different angle if one exists in the data): ${blockedTypes.join(", ")}`);
  }

  const contentBlocked = ctx.contentBlockedThemes as string[] | undefined;
  if (contentBlocked?.length) {
    lines.push(`Recently used themes (these words appeared in 2+ of the last 3 nudge messages — prefer a fresh angle, but use your judgment if this is genuinely the most relevant thing today): ${contentBlocked.join(", ")}`);
  }

  if (ctx.benchConsistencyTheme === true) {
    lines.push(`BENCHED ANGLE (overused in recent nudges): the logging streak, "X days straight/logged", "day streak", and weight "since you started / from where you started". Do NOT open with or center any of these today. Consistency is assumed for an established user — they do not need reminding. Lead with a specific food, a micronutrient, a pattern, or how they have been feeling instead.`);
  }

  const persistentThemes = ctx.persistentThemes as string[] | undefined;
  if (persistentThemes?.length) {
    lines.push(`Overused themes (appeared in 5+ of the last 14 nudges — find a different angle if one exists, but never let this be a reason to return null): ${persistentThemes.join(", ")}`);
  }

  const feelCorrelations = ctx.feelLogCorrelations as Array<{
    dayKey: string; dayOfWeek: string; tag: string; logHour: number;
    calories: number; protein: number; carbs: number; fat: number;
    mealCount: number; firstMealHour?: number; hadWorkout: boolean;
  }> | undefined;
  if (feelCorrelations?.length) {
    const fmt = (h: number) => { const hh = h % 12 || 12; return `${hh}${h < 12 ? "am" : "pm"}`; };
    lines.push(`Energy check-ins with that day's food context (tag | check-in time | kcal | protein | logs | workout):`);
    feelCorrelations.forEach((c) => {
      const wk = c.hadWorkout ? " | workout day" : "";
      lines.push(`  ${c.dayOfWeek} ${fmt(c.logHour)}: ${c.tag.replace(/_/g, " ")} | ${c.calories} kcal / ${c.protein}g protein / ${c.mealCount} log${c.mealCount !== 1 ? "s" : ""}${wk}`);
    });
  } else {
    const feelLogs = ctx.recentFeelLogs as Array<{ ts: number; tag: string }> | undefined;
    if (feelLogs?.length) {
      const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
      const feelStr = feelLogs.map((f) => {
        const d = new Date(f.ts);
        const day = DOW[d.getDay()];
        const hour = d.getHours();
        const h = hour % 12 || 12;
        const period = hour < 12 ? "am" : "pm";
        return `${day} ${h}${period} - ${f.tag.replace(/_/g, " ")}`;
      }).join(", ");
      lines.push(`How the user has been feeling (recent logs): ${feelStr}`);
    }
  }

  const water = ctx.waterIntake as { consumedMl: number; goalMl: number; pct: number } | undefined;
  if (water) {
    lines.push(`Water today: ${water.consumedMl}ml / ${water.goalMl}ml goal (${water.pct}%)`);
  }

  const wt = ctx.weightTrend as { currentKg: number; startKg: number; changeKg: number; entryCount: number; daysSinceFirst: number } | undefined;
  if (wt) {
    const imperial = (profile?.units as string) === "imperial";
    const fmt = (kg: number) => imperial ? `${Math.round(kg * 2.20462)}lbs` : `${kg}kg`;
    const dir = wt.changeKg < 0 ? "down" : wt.changeKg > 0 ? "up" : "stable";
    // When consistency is benched, drop the "started at X, now Y" anchor — that phrasing is the
    // source of the repetitive "X pounds from where you started" opener. Keep only the direction.
    if (ctx.benchConsistencyTheme === true) {
      lines.push(`Weight trend (${wt.entryCount} weigh-ins over ${wt.daysSinceFirst} days): ${dir} ${fmt(Math.abs(wt.changeKg))} recently (do not frame as "since you started")`);
    } else {
      lines.push(`Weight trend (${wt.entryCount} weigh-ins over ${wt.daysSinceFirst} days): ${dir} ${fmt(Math.abs(wt.changeKg))} | started at ${fmt(wt.startKg)}, now ${fmt(wt.currentKg)}`);
    }
  }

  const avgDailySteps = ctx.avgDailySteps as number | undefined;
  const activeDaysThisWeek = ctx.activeDaysThisWeek as number | undefined;
  if (avgDailySteps != null) {
    lines.push(`Activity (from Apple Health): avg ${avgDailySteps.toLocaleString()} steps/day this week${activeDaysThisWeek != null ? `, ${activeDaysThisWeek} active days (5k+ steps)` : ""}`);
  }

  const avgSleepHours = ctx.avgSleepHours as number | undefined;
  const shortNightsThisWeek = ctx.shortNightsThisWeek as number | undefined;
  const lastNightSleepHours = ctx.lastNightSleepHours as number | undefined;
  if (avgSleepHours != null) {
    const lastNightStr = lastNightSleepHours != null ? `, last night ${lastNightSleepHours}h` : "";
    const shortStr = shortNightsThisWeek ? `, ${shortNightsThisWeek} night${shortNightsThisWeek !== 1 ? "s" : ""} under 6h` : "";
    lines.push(`Sleep (from Apple Health): avg ${avgSleepHours}h/night this week${shortStr}${lastNightStr}`);
  }

  const ft = ctx.followThrough as { nudgeType: string; nudgeMessage: string; minutesSinceNudge: number; mealsLoggedSince: number; caloriesSince: number; proteinSince: number } | undefined;
  if (ft) {
    const hrs = Math.floor(ft.minutesSinceNudge / 60);
    const timeAgo = hrs >= 1 ? `${hrs}h ago` : `${ft.minutesSinceNudge}m ago`;
    lines.push(`Last nudge (${ft.nudgeType}, ${timeAgo}): "${ft.nudgeMessage}"`);
    if (ft.mealsLoggedSince > 0) {
      lines.push(`Logged since that nudge: ${ft.mealsLoggedSince} meal${ft.mealsLoggedSince !== 1 ? "s" : ""} | ${ft.caloriesSince} kcal | ${ft.proteinSince}g protein`);
    } else {
      lines.push(`No meals logged since that nudge.`);
    }
  }

  const refl = ctx.reflectionSummary as {
    topProblem: { label: string; low: number; n: number } | null;
    dip: { time: string; count: number; days: number } | null;
    changes: Array<{ label: string; direction: "better" | "worse" | "flat" | null }>;
    reflectionsLogged: number;
  } | undefined;
  if (refl && refl.reflectionsLogged >= 3) {
    const parts: string[] = [];
    if (refl.topProblem) parts.push(`${refl.topProblem.label} is the area they most often rate low (${refl.topProblem.low} of ${refl.topProblem.n} nights)`);
    if (refl.dip) parts.push(`energy dips most in the ${refl.dip.time.toLowerCase()} (${refl.dip.count} of ${refl.dip.days} nights)`);
    if (refl.changes.length) {
      const cs = refl.changes.map((c) => `${c.label}${c.direction === "better" ? " (seems to be helping)" : c.direction === "worse" ? " (not helping yet)" : ""}`).join(", ");
      parts.push(`habits they've kept: ${cs}`);
    }
    if (parts.length) {
      lines.push(`\nNightly reflections (the user's OWN self-reported feelings — use these EXACT counts, never invent, treat as self-report not measurement, and hedge as association not cause): ${parts.join("; ")}.`);
    }
  }

  lines.push(`\nTRACKED NUTRIENTS: The app only measures these vitamins and minerals: ${Object.values(NUTRIENT_DISPLAY_NAMES).join(", ")}. Only ever reference nutrients from this list, never any outside it.`);

  const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const todayDayOfWeek = (ctx.todayDayOfWeek as string | undefined) ?? DOW[new Date().getDay()];
  const windowLine = nudgeIntentWindow
    ? `Intent window (when this nudge was generated): ${nudgeIntentWindow}`
    : `Time of day: ${activeWindow}`;
  lines.push(`\nToday is ${todayDayOfWeek}. ${windowLine}`);
  if (nudgeIntentWindow === "morning") {
    lines.push(`\nAnalyze the historical data above. What is the single most useful pattern, trend, or insight to set this person up for today? If the user is active (logged within the last 2 days), always return something — use encouragement if nothing more specific stands out.`);
  } else if (nudgeIntentWindow === "evening") {
    lines.push(`\nAnalyze both today's data and the historical patterns above. What is the single most useful, specific observation about how today went or what to carry forward? If the user is active (logged within the last 2 days), always return something — use encouragement if nothing more specific stands out.`);
  } else {
    lines.push(`\nAnalyze the data above. What is the single most useful, specific thing to tell this person right now? Theme overlap with recent nudges is not a reason to return null — find a fresh angle. Only return null if the user hasn't logged in several days and there is truly nothing in the data worth responding to.`);
  }

  // Append the medical guardrail ONLY when the user has shared health context — otherwise this
  // prompt is unchanged, so ordinary nudges are byte-for-byte identical to before.
  if (mentionsHealthContext(profile?.freeformFocus as string | undefined, profile?.bodyPriority as string | undefined, (profile?.dietaryRestrictions as string[] | undefined)?.join(" "))) {
    lines.push(HEALTH_MEDICAL_GUARDRAIL);
  }

  return lines.join("\n");
}

// Strip em dashes and en dashes from generated nudge text — they render as garbage in push notifications.
function stripDashes(text: string): string {
  return text
    .replace(/—/g, ",")   // em dash → comma
    .replace(/–/g, ",")   // en dash → comma
    .replace(/--/g, ",");      // double hyphen → comma
}

export function sanitizeNudgeFields<T extends Record<string, unknown>>(nudge: T): T {
  const out = { ...nudge };
  for (const key of ["message", "why", "action"] as const) {
    if (typeof out[key] === "string") {
      (out as Record<string, unknown>)[key] = stripDashes(out[key] as string);
    }
  }
  return out;
}

export const WEEKLY_SUMMARY_SYSTEM_PROMPT = `CRITICAL: Respond ONLY with valid JSON. No analysis, no reasoning, no text outside the JSON object.

You are a personal nutrition coach writing a short Sunday recap for someone who's been logging their food. Warm, specific, reflective. Not a report.

STRUCTURE: Exactly three sentences. One per beat. Each stands on its own:
(1) Acknowledge consistency or effort this week. Specific to what actually happened.
(2) One standout observation, the single most interesting or useful thing from the data. One thing only. Do not stack observations or pivot mid-sentence.
(3) One open thought to carry forward. A question or unresolved observation they can sit with. Not a directive. Something that will still feel relevant in two days.

RULES:
- STREAK RULE: If a streak is provided, the days logged this week are already part of it. Never frame them as additive ("54 days straight and 7 more this week" implies 61 total, which is wrong and confusing). Reference the streak OR the week's effort, not both as separate counts.
- NO RAW NUMBERS: Do not write specific calorie or macro values (e.g. "1864 calories", "77g protein"). Use relative language: "close to target", "the strongest day", "noticeably lower", "more than usual".
- Never open with "This week" or "You've". Start with what you noticed, a day, a pattern, the food, the effort.
- Sound like a person, not a system.
- 60–80 words total. Finish your last sentence before that limit, never mid-thought. No line breaks or newlines.
- No food suggestions.
- No clichés: "crush it", "you've got this", "fresh start", "amazing", "great job", "keep it up"
- CRITICAL: Never use em dashes (— or —). Use commas or rewrite as separate sentences.
- No percentages. Say "most days", "the one strong day", "almost every time" instead.
- ACTIVITY AND SLEEP: If activity or sleep data is present, weave it in naturally only when it adds genuine insight — "an active week" or "a few short nights" as supporting color, never as the main beat. Never use steps or sleep to adjust calorie framing or suggest eating more.
- TIME REFERENCES: When mentioning when food was eaten, say "this morning", "this afternoon", or "this evening" (or a day) — never a specific clock time, since logged times aren't precise.

Return ONLY valid JSON:
{"message": "..."}`;

export function buildWeeklySummaryPrompt(ctx: Record<string, unknown>): string {
  const lines: string[] = [];

  const profile = ctx.profile as { firstName?: string; goalDirection?: string; freeformFocus?: string; units?: string } | undefined;
  if (profile?.firstName) lines.push(`User: ${profile.firstName}`);
  if (profile?.goalDirection) lines.push(`Goal direction: ${profile.goalDirection}`);
  if (profile?.freeformFocus) lines.push(`Personal focus: ${profile.freeformFocus}`);

  const last7 = ctx.last7Days as Array<{ dayOfWeek: string; logged: boolean; calories: number; protein: number; hasWorkout: boolean }> | undefined;
  if (last7?.length) {
    const logged = last7.filter((d) => d.logged);
    lines.push(`\nThis week (${logged.length} of 7 days logged):`);
    for (const d of last7) {
      if (d.logged) {
        lines.push(`  ${d.dayOfWeek}: ${d.calories} kcal | ${d.protein}g protein${d.hasWorkout ? " | workout" : ""}`);
      } else {
        lines.push(`  ${d.dayOfWeek}: (not logged)`);
      }
    }
    if (logged.length > 0) {
      const avgCal = Math.round(logged.reduce((s, d) => s + d.calories, 0) / logged.length);
      const avgPro = Math.round(logged.reduce((s, d) => s + d.protein, 0) / logged.length);
      lines.push(`  Logged-day averages: ${avgCal} kcal | ${avgPro}g protein`);
    }
  }

  const streak = ctx.streak as number | undefined;
  if (streak != null && streak > 0) {
    lines.push(`Current streak: ${streak} day${streak !== 1 ? "s" : ""}`);
  }

  const priorWeeks = ctx.priorWeeks as Array<{ weekLabel: string; daysLogged: number; avgCalories: number; avgProtein: number }> | undefined;
  if (priorWeeks?.length) {
    lines.push(`\nPrior weeks:`);
    for (const w of priorWeeks.slice(0, 3)) {
      lines.push(`  ${w.weekLabel}: ${w.daysLogged}/7 days logged | avg ${w.avgCalories} kcal | avg ${w.avgProtein}g protein`);
    }
  }

  const feels = ctx.feelLogCorrelations as Array<{ dayOfWeek: string; tag: string; calories: number; protein: number; mealCount: number }> | undefined;
  if (feels?.length) {
    lines.push(`\nEnergy check-ins this week:`);
    for (const f of feels.slice(0, 5)) {
      lines.push(`  ${f.dayOfWeek}: ${f.tag} | ${f.calories} kcal | ${f.protein}g protein | ${f.mealCount} log${f.mealCount !== 1 ? "s" : ""}`);
    }
  }

  const wt = ctx.weightTrend as { currentKg: number; changeKg: number; entryCount: number; daysSinceFirst: number } | undefined;
  if (wt && wt.entryCount >= 2) {
    const imperial = (profile?.units as string) === "imperial";
    const dir = wt.changeKg < 0 ? "down" : wt.changeKg > 0 ? "up" : "stable";
    const change = imperial
      ? `${(Math.abs(wt.changeKg) * 2.20462).toFixed(1)}lbs`
      : `${Math.abs(wt.changeKg).toFixed(1)}kg`;
    lines.push(`\nWeight trend: ${dir} ${change} over ${wt.daysSinceFirst} days (${wt.entryCount} weigh-ins)`);
  }

  const avgSteps = ctx.avgDailySteps as number | undefined;
  const activeDays = ctx.activeDaysThisWeek as number | undefined;
  if (avgSteps != null) {
    lines.push(`\nActivity (from Apple Health): avg ${avgSteps.toLocaleString()} steps/day${activeDays != null ? `, ${activeDays} active days (5k+ steps)` : ""}`);
  }

  const avgSleep = ctx.avgSleepHours as number | undefined;
  const shortNights = ctx.shortNightsThisWeek as number | undefined;
  if (avgSleep != null) {
    lines.push(`Sleep (from Apple Health): avg ${avgSleep}h/night${shortNights ? `, ${shortNights} night${shortNights !== 1 ? "s" : ""} under 6h` : ""}`);
  }

  lines.push(`\nIMPORTANT: The calorie and protein numbers above are for your analysis only. Never quote any specific calorie or protein number in your message. Use relative language only: "strong day", "below average", "close to target", "more than usual", "the best day of the week".`);
  lines.push(`\nWrite a warm, reflective Sunday recap. Three beats woven naturally together: acknowledge their consistency or effort, surface one standout pattern or observation, leave them with one thing to carry into the coming week. No food suggestions. No lists.`);

  if (mentionsHealthContext(profile?.freeformFocus)) {
    lines.push(HEALTH_MEDICAL_GUARDRAIL);
  }

  return lines.join("\n");
}
