// ============================================================================
// StudyHub — Intelligent Student Engagement & Retention Notification Engine
//
// Core principles:
//   1. StudyHub is a helpful academic companion, not a spammy app.
//   2. Every notification has a meaningful academic purpose (real question,
//      weak-topic nudge, morning plan, or evening reflection).
//   3. Habit-aware scheduling: learns each student's typical study hour,
//      respects quiet hours, post-session cooldowns, and daily caps.
//   4. Never repeats the same message template or recently answered question.
//   5. Never invents questions or makes false claims about student performance.
// ============================================================================

const crypto = require('crypto');

const DEFAULT_TIMEZONE = 'Africa/Blantyre';
const DEFAULT_PREFS = {
  enabled: true,
  morning_enabled: true,
  afternoon_enabled: true,
  evening_enabled: true,
  inactive_enabled: true,
  quiz_challenges_enabled: true,
  quiet_hours_start: 22,
  quiet_hours_end: 7,
  timezone: DEFAULT_TIMEZONE,
  max_per_day: 2,
  preferred_study_hour: null,
  activity_hours: {},
  last_session_ended_at: null,
};

// ----------------------------------------------------------------------------
// Helpers: Name, Timezone, Quiet Hours, Text Cleaning
// ----------------------------------------------------------------------------

function extractFirstName(fullName) {
  if (!fullName || typeof fullName !== 'string') return '';
  const cleaned = fullName.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const first = cleaned.split(' ')[0];
  if (!first || first.length < 2) return '';
  return first.charAt(0).toUpperCase() + first.slice(1);
}

function getLocalHour(date = new Date(), timeZone = DEFAULT_TIMEZONE) {
  try {
    const fmt = new Intl.DateTimeFormat('en-US', {
      timeZone: timeZone || DEFAULT_TIMEZONE,
      hour: 'numeric',
      hour12: false,
    });
    const parts = fmt.formatToParts(date);
    const hourPart = parts.find((p) => p.type === 'hour');
    const h = parseInt(hourPart?.value, 10);
    if (!Number.isNaN(h)) return h === 24 ? 0 : h;
  } catch {
    // Invalid timezone string -> fall back to CAT (UTC+2)
  }
  return (date.getUTCHours() + 2) % 24;
}

function getLocalDateKey(date = new Date(), timeZone = DEFAULT_TIMEZONE) {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: timeZone || DEFAULT_TIMEZONE,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    return fmt.format(date);
  } catch {
    return new Date(date.getTime() + 2 * 3600 * 1000).toISOString().split('T')[0];
  }
}

function isWithinQuietHours(localHour, start = 22, end = 7) {
  if (start === end) return false;
  if (start > end) {
    // Wrap-around overnight, e.g. 22:00 -> 07:00
    return localHour >= start || localHour < end;
  }
  return localHour >= start && localHour < end;
}

function cleanQuestionPreview(rawText, maxLen = 135) {
  if (!rawText || typeof rawText !== 'string') return '';
  let text = rawText
    .replace(/\(\s*\d+\s*marks?\s*\)/gi, '')
    .replace(/\$\$/g, '')
    .replace(/\$/g, '')
    .replace(/\\text\{([^}]*)\}/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();

  if (text.length <= maxLen) return text;
  const cut = text.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  return (lastSpace > 60 ? cut.slice(0, lastSpace) : cut).trim() + '…';
}

function isSelfContainedQuestion(q) {
  if (!q || !q.question) return false;
  const lower = q.question.toLowerCase();
  // Avoid questions that cannot be understood without a diagram/figure
  if (
    lower.includes('in reference to the figure') ||
    lower.includes('refer to the figure') ||
    lower.includes('shown in figure') ||
    lower.includes('diagram below') ||
    lower.includes('table below')
  ) {
    return false;
  }
  return q.question.trim().length >= 15;
}

function computePeakStudyHour(activityHours) {
  if (!activityHours || typeof activityHours !== 'object') return null;
  let total = 0;
  let bestHour = null;
  let bestCount = 0;
  for (const [hrStr, count] of Object.entries(activityHours)) {
    const hr = parseInt(hrStr, 10);
    const c = Number(count) || 0;
    if (Number.isInteger(hr) && hr >= 0 && hr <= 23 && c > 0) {
      total += c;
      if (c > bestCount) {
        bestCount = c;
        bestHour = hr;
      }
    }
  }
  // Require at least 3 recorded activity events before trusting learned habit
  return total >= 3 ? bestHour : null;
}

// ----------------------------------------------------------------------------
// Personality-Driven Message Templates & Rotation
// ----------------------------------------------------------------------------

const MESSAGE_TEMPLATES = {
  morning_plan: [
    {
      key: 'morning_plan_1',
      title: ({ firstName }) => (firstName ? `Good morning, ${firstName}! ☀️` : 'Good morning! ☀️'),
      body: ({ course }) =>
        course
          ? `What's one ${course} concept you're going to master today? A quick 10-minute start sets the tone.`
          : "What's one topic you're going to understand today? Just 10 minutes makes a difference.",
    },
    {
      key: 'morning_plan_2',
      title: ({ firstName }) => (firstName ? `Morning, ${firstName}! 📚` : 'Morning study check-in 📚'),
      body: ({ course }) =>
        course
          ? `A little ${course} revision this morning could save you hours before exams.`
          : 'A little revision today could save you hours before exams. Ready for one quick concept?',
    },
    {
      key: 'morning_plan_3',
      title: () => 'Start light, finish strong 🌱',
      body: ({ firstName, course }) =>
        firstName
          ? `Hey ${firstName}, your books haven't opened themselves today. Pick one ${course || 'topic'} and take 5 minutes!`
          : `Your books haven't opened themselves today. Pick one ${course || 'topic'} and take 5 minutes!`,
    },
  ],
  afternoon_quiz: [
    {
      key: 'afternoon_quiz_1',
      title: ({ firstName }) => (firstName ? `Got 5 minutes, ${firstName}?` : 'Got 5 minutes?'),
      body: ({ course }) =>
        course
          ? `Let's test what you remember in ${course}. One quick question keeps it fresh.`
          : "Let's test what you remember from yesterday with a quick study check.",
    },
    {
      key: 'afternoon_quiz_2',
      title: () => 'Quick study break? 🧠',
      body: ({ firstName, course }) =>
        firstName
          ? `Hey ${firstName}, just 10 minutes of ${course || 'studying'} today is better than zero.`
          : `Just 10 minutes of ${course || 'studying'} today is better than zero. Let's get something done.`,
    },
    {
      key: 'afternoon_quiz_3',
      title: () => 'Your future GPA is watching 👀',
      body: ({ firstName, course }) =>
        firstName
          ? `${firstName}, let's knock out one short ${course || 'practice'} session before the day gets away.`
          : `Let's knock out one short ${course || 'practice'} session today.`,
    },
  ],
  evening_reflect: [
    {
      key: 'evening_reflect_1',
      title: ({ firstName }) => (firstName ? `Before you call it a day, ${firstName}` : 'Before you call it a day'),
      body: ({ course }) =>
        course
          ? `Let's revise one important concept in ${course} so it sticks overnight.`
          : "Let's revise one important concept before you rest.",
    },
    {
      key: 'evening_reflect_2',
      title: () => 'You made it through another day ✨',
      body: ({ firstName, course }) =>
        firstName
          ? `Give yourself 5 minutes to review ${course || 'something'} today, ${firstName}. Future you will thank you.`
          : `Give yourself 5 minutes to review ${course || 'something'} today.`,
    },
    {
      key: 'evening_reflect_3',
      title: ({ streak }) => (streak > 1 ? `Keep your ${streak}-day streak alive 🔥` : 'Quick evening recap 🌙'),
      body: ({ course }) =>
        course
          ? `A short ${course} review tonight locks in what you studied today.`
          : 'A short 5-minute review tonight locks in what you studied today.',
    },
  ],
  inactive_nudge: [
    {
      key: 'inactive_1',
      title: ({ firstName }) => (firstName ? `Seriously, ${firstName}? 😂` : 'We miss studying with you! 😂'),
      body: () => 'You visited StudyHub and disappeared. Your notes are waiting!',
    },
    {
      key: 'inactive_2',
      title: ({ firstName }) => (firstName ? `${firstName}! 😅` : 'Hey there! 😅'),
      body: () => "You disappeared on us. Your semester isn't going to study itself!",
    },
    {
      key: 'inactive_3',
      title: () => "It's been a little quiet here",
      body: ({ firstName }) =>
        firstName
          ? `We haven't studied together in a while, ${firstName}. Ready to get back on track?`
          : "We haven't studied together in a while. Ready to get back on track?",
    },
    {
      key: 'inactive_4',
      title: () => "Don't let today slip by 🎯",
      body: ({ firstName }) =>
        firstName
          ? `${firstName}, just 10 minutes today is all it takes to rebuild momentum.`
          : 'Just 10 minutes today is all it takes to rebuild your study momentum.',
    },
  ],
  weak_topic: [
    {
      key: 'weak_topic_1',
      title: ({ course }) => (course ? `${course} needs a quick check-in` : 'Let’s sharpen a tricky topic'),
      body: ({ topic }) =>
        topic
          ? `Still mastering ${topic}? Let's practise one question together.`
          : 'Ready to turn a tricky topic into a strength? Try one quick question.',
    },
    {
      key: 'weak_topic_2',
      title: ({ firstName }) => (firstName ? `Quick boost for you, ${firstName} 💡` : 'Quick topic boost 💡'),
      body: ({ course, topic }) =>
        course && topic
          ? `Your ${course} (${topic}) knowledge needs a little attention. Ready for a quick challenge?`
          : `Your ${course || 'recent'} topic needs a little attention. Ready for a quick challenge?`,
    },
  ],
  question_challenge: [
    {
      key: 'question_1',
      title: ({ course }) => (course ? `Quick challenge! 🌱 ${course}` : 'Quick challenge! 🌱'),
      body: ({ questionPreview }) => questionPreview,
    },
    {
      key: 'question_2',
      title: ({ course }) => (course ? `Can you solve this? 🎯 ${course}` : 'Can you solve this? 🎯'),
      body: ({ questionPreview }) => questionPreview,
    },
    {
      key: 'question_3',
      title: ({ course }) => (course ? `Test your ${course} knowledge!` : 'Test your knowledge!'),
      body: ({ questionPreview }) => questionPreview,
    },
    {
      key: 'question_4',
      title: ({ topic, course }) =>
        topic ? `Think you know ${topic}?` : `Think you know ${course || 'this'}?`,
      body: ({ questionPreview }) => questionPreview,
    },
  ],
};

function pickRotatedTemplate(category, recentTemplateKeys = [], vars = {}) {
  const pool = MESSAGE_TEMPLATES[category] || MESSAGE_TEMPLATES.afternoon_quiz;
  const recentSet = new Set(recentTemplateKeys);
  const fresh = pool.filter((t) => !recentSet.has(t.key));
  const candidates = fresh.length > 0 ? fresh : pool;

  // Deterministic-feeling variety: pick least-recently-used among candidates
  let chosen = candidates[0];
  if (fresh.length === 0 && recentTemplateKeys.length > 0) {
    let oldestIdx = -1;
    for (const t of candidates) {
      const idx = recentTemplateKeys.indexOf(t.key);
      if (idx === -1 || idx > oldestIdx) {
        oldestIdx = idx;
        chosen = t;
      }
    }
  } else if (candidates.length > 1) {
    chosen = candidates[Math.floor(Math.random() * candidates.length)];
  }

  return {
    templateKey: chosen.key,
    title: chosen.title(vars),
    body: chosen.body(vars),
  };
}

// ----------------------------------------------------------------------------
// Course & Question Retrieval (Grounded in Real Supabase Data)
// ----------------------------------------------------------------------------

async function resolveStudentCourses(supabaseAdmin, profile) {
  if (!profile?.program) return [];

  let programId = profile.program_id || null;
  if (!programId) {
    const { data: exactProg } = await supabaseAdmin
      .from('programs')
      .select('id, name')
      .eq('name', profile.program)
      .maybeSingle();

    if (exactProg) {
      programId = exactProg.id;
    } else {
      const cleanKeyword = profile.program
        .replace(/^(bachelor of (science|arts) in|bsc in|diploma in)\s+/i, '')
        .split('/')[0]
        .trim();
      if (cleanKeyword) {
        const { data: progList } = await supabaseAdmin
          .from('programs')
          .select('id, name')
          .ilike('name', `%${cleanKeyword}%`)
          .limit(1);
        if (progList?.[0]) programId = progList[0].id;
      }
    }

    if (!programId) {
      const { data: aliasRow } = await supabaseAdmin
        .from('program_aliases')
        .select('program_id')
        .ilike('alias', `%${profile.program}%`)
        .maybeSingle();
      if (aliasRow?.program_id) programId = aliasRow.program_id;
    }
  }

  if (!programId) return [];

  const semNum = parseInt(profile.semester, 10);
  let q = supabaseAdmin.from('courses').select('id, course_name, course_code, semester').eq('program_id', programId);
  if (!Number.isNaN(semNum)) q = q.eq('semester', semNum);

  const { data: semCourses } = await q;
  if (semCourses?.length) return semCourses;

  const { data: allProgCourses } = await supabaseAdmin
    .from('courses')
    .select('id, course_name, course_code, semester')
    .eq('program_id', programId);
  return allProgCourses || [];
}

async function selectEngagingQuestion(supabaseAdmin, { userId, courses, weakTopics = [], recentQuestionIds = [] }) {
  const courseIds = (courses || []).map((c) => c.id).filter(Boolean);
  if (courseIds.length === 0) return null;

  // Fetch questions user already answered recently (last 7 days) so we don't repeat
  const sevenDaysAgo = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
  const { data: progressRows } = await supabaseAdmin
    .from('user_progress')
    .select('question_id, correct_count, incorrect_count, last_reviewed, topic')
    .eq('user_id', userId);

  const recentlyAnsweredIds = new Set(
    (progressRows || [])
      .filter((p) => p.last_reviewed && p.last_reviewed >= sevenDaysAgo && (p.correct_count || 0) > 0)
      .map((p) => p.question_id)
  );
  const weakProgressTopics = (progressRows || [])
    .filter((p) => (p.incorrect_count || 0) > (p.correct_count || 0) && p.topic)
    .map((p) => p.topic);

  const allWeakTopics = [...new Set([...(weakTopics || []).map((w) => w.topic), ...weakProgressTopics].filter(Boolean))];
  const excludedIds = new Set([...recentlyAnsweredIds, ...(recentQuestionIds || [])]);

  // Query real questions from past_papers for the student's enrolled courses
  const { data: candidates, error } = await supabaseAdmin
    .from('past_papers')
    .select('id, course, course_id, topic, question, question_type, needs_review')
    .in('course_id', courseIds)
    .eq('needs_review', false)
    .limit(60);

  if (error || !candidates?.length) return null;

  const eligible = candidates.filter(
    (q) => !excludedIds.has(q.id) && isSelfContainedQuestion(q)
  );
  if (!eligible.length) return null;

  // Prioritize: (1) weak topic match, (2) MCQ / concise question, (3) random among top tier
  const weakMatches = allWeakTopics.length
    ? eligible.filter((q) => q.topic && allWeakTopics.some((wt) => q.topic.toLowerCase().includes(wt.toLowerCase())))
    : [];

  const pool = weakMatches.length > 0 ? weakMatches : eligible;
  // Prefer shorter, punchier questions for push notifications
  const concise = pool.filter((q) => q.question.trim().length <= 160);
  const finalPool = concise.length > 0 ? concise : pool;

  return finalPool[Math.floor(Math.random() * finalPool.length)];
}

// ----------------------------------------------------------------------------
// Preferences & Logging Helpers (Resilient if migration not yet applied)
// ----------------------------------------------------------------------------

async function getUserPreferences(supabaseAdmin, userId) {
  try {
    const { data, error } = await supabaseAdmin
      .from('notification_preferences')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();
    if (error) return { ...DEFAULT_PREFS };
    return { ...DEFAULT_PREFS, ...(data || {}) };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

async function getRecentNotificationLogs(supabaseAdmin, userId, days = 14) {
  try {
    const since = new Date(Date.now() - days * 86400 * 1000).toISOString();
    const { data, error } = await supabaseAdmin
      .from('notification_logs')
      .select('id, category, template_key, question_id, sent_at, status')
      .eq('user_id', userId)
      .gte('sent_at', since)
      .order('sent_at', { ascending: false })
      .limit(40);
    if (error) return [];
    return data || [];
  } catch {
    return [];
  }
}

async function recordNotificationLog(supabaseAdmin, entry) {
  try {
    const { error } = await supabaseAdmin.from('notification_logs').insert(entry);
    if (error && !error.message?.includes('does not exist')) {
      console.warn('[NotificationEngine] log insert warning:', error.message);
    }
  } catch {
    // Non-blocking
  }
}

// ----------------------------------------------------------------------------
// FCM Delivery Helper
// ----------------------------------------------------------------------------

async function sendFcmToTokens({ admin, supabaseAdmin, tokens, title, body, data }) {
  const tokenList = [...new Set((tokens || []).filter(Boolean))];
  if (!tokenList.length) return { successCount: 0, failureCount: 0, errorCode: 'no_tokens' };

  const targetUrl = data?.url || '/';
  const message = {
    tokens: tokenList,
    notification: {
      title,
      body,
      imageUrl: 'https://studyhub-backend-opdd.onrender.com/icons/icon-192x192.png',
    },
    android: {
      priority: 'high',
      notification: {
        title,
        body,
        icon: 'ic_stat_studyhub',
        color: '#2563eb',
        sound: 'default',
        channelId: 'studyhub_channel',
        priority: 'high',
        defaultSound: true,
        defaultVibrateTimings: true,
        visibility: 'public',
      },
    },
    data: Object.fromEntries(
      Object.entries({ ...data, title, body, url: targetUrl }).map(([k, v]) => [k, String(v ?? '')])
    ),
    webpush: {
      notification: {
        title,
        body,
        icon: '/icons/icon-192x192.png',
      },
      fcmOptions: {
        link: targetUrl,
      },
    },
  };

  const response = await admin.messaging().sendEachForMulticast(message);
  const invalid = [];
  let firstErrorCode = null;
  let firstMessageId = null;

  response.responses.forEach((r, i) => {
    if (r.success && !firstMessageId) {
      firstMessageId = r.messageId || null;
    }
    if (!r.success) {
      if (!firstErrorCode) firstErrorCode = r.error?.code || 'unknown_error';
      if (
        r.error?.code?.includes('registration-token-not-registered') ||
        r.error?.code?.includes('invalid-registration-token')
      ) {
        invalid.push(tokenList[i]);
      }
    }
  });

  if (invalid.length) {
    await supabaseAdmin.from('fcm_tokens').delete().in('token', invalid);
  }

  return {
    successCount: response.successCount,
    failureCount: response.failureCount,
    errorCode: response.successCount > 0 ? null : firstErrorCode,
    messageId: firstMessageId,
  };
}

// ----------------------------------------------------------------------------
// Decision Engine: Choose the Right Notification for One Student Right Now
// ----------------------------------------------------------------------------

function evaluateUserEligibility({ profile, prefs, recentLogs, now = new Date() }) {
  if (!prefs.enabled) return { eligible: false, reason: 'notifications_disabled' };

  const tz = prefs.timezone || DEFAULT_TIMEZONE;
  const localHour = getLocalHour(now, tz);
  const localToday = getLocalDateKey(now, tz);

  // 1. Respect Quiet Hours
  if (isWithinQuietHours(localHour, prefs.quiet_hours_start, prefs.quiet_hours_end)) {
    return { eligible: false, reason: 'quiet_hours', localHour };
  }

  // 2. Post-session cooldown (90 minutes after active study)
  const lastActiveTs = Math.max(
    profile?.last_active ? new Date(profile.last_active).getTime() : 0,
    prefs?.last_session_ended_at ? new Date(prefs.last_session_ended_at).getTime() : 0
  );
  if (lastActiveTs > 0 && now.getTime() - lastActiveTs < 90 * 60 * 1000) {
    return { eligible: false, reason: 'recent_study_session', localHour };
  }

  // 3. Daily frequency cap & minimum 4-hour cooldown
  const sentLogs = (recentLogs || []).filter((l) => l.status === 'sent');
  const sentToday = sentLogs.filter((l) => getLocalDateKey(new Date(l.sent_at), tz) === localToday);
  if (sentToday.length >= (prefs.max_per_day || 2)) {
    return { eligible: false, reason: 'daily_cap_reached', localHour };
  }

  if (sentLogs.length > 0) {
    const lastSentMs = new Date(sentLogs[0].sent_at).getTime();
    if (now.getTime() - lastSentMs < 4 * 60 * 60 * 1000) {
      return { eligible: false, reason: 'cooldown_4h', localHour };
    }
  }

  // 4. Determine inactivity duration
  const hoursInactive = lastActiveTs > 0 ? (now.getTime() - lastActiveTs) / (1000 * 60 * 60) : null;

  // If inactive >= 48 hours, check if we already sent an inactive nudge in the last 72h
  if (hoursInactive !== null && hoursInactive >= 48 && prefs.inactive_enabled) {
    const lastInactive = sentLogs.find((l) => l.category === 'inactive_nudge');
    const hoursSinceInactiveNudge = lastInactive
      ? (now.getTime() - new Date(lastInactive.sent_at).getTime()) / (1000 * 60 * 60)
      : Infinity;

    // Only send inactive nudges during reasonable daytime hours (9..20) and max once per 72h
    if (localHour >= 9 && localHour <= 20 && hoursSinceInactiveNudge >= 72) {
      return { eligible: true, slot: 'inactive_nudge', localHour, hoursInactive };
    }
    // If we already nudged them recently and they're still inactive > 72h, don't spam them daily
    if (hoursInactive >= 72) {
      return { eligible: false, reason: 'inactive_backoff', localHour };
    }
  }

  // 5. Habit-aware window: if student has a learned peak study hour, nudge 0-1h before it
  const peakHour = prefs.preferred_study_hour ?? computePeakStudyHour(prefs.activity_hours);
  const isHabitWindow =
    peakHour !== null && (localHour === peakHour || localHour === (peakHour + 23) % 24);

  if (isHabitWindow) {
    const alreadySentHabitToday = sentToday.some(
      (l) => l.category === 'question_challenge' || l.category === 'weak_topic'
    );
    if (!alreadySentHabitToday) {
      return { eligible: true, slot: 'habit_challenge', localHour, peakHour };
    }
  }

  // 6. Time-of-day windows (only if not already sent for that window today)
  if (localHour >= 7 && localHour <= 10 && prefs.morning_enabled) {
    if (!sentToday.some((l) => l.category === 'morning_plan')) {
      return { eligible: true, slot: 'morning_plan', localHour };
    }
  }

  if (localHour >= 12 && localHour <= 16 && prefs.afternoon_enabled) {
    if (!sentToday.some((l) => l.category === 'afternoon_quiz' || l.category === 'question_challenge')) {
      return { eligible: true, slot: 'afternoon_quiz', localHour };
    }
  }

  if (localHour >= 18 && localHour <= 21 && prefs.evening_enabled) {
    if (!sentToday.some((l) => l.category === 'evening_reflect')) {
      return { eligible: true, slot: 'evening_reflect', localHour };
    }
  }

  return { eligible: false, reason: 'outside_schedule_window', localHour };
}

async function buildNotificationForUser({ supabaseAdmin, profile, prefs, recentLogs, slot }) {
  const firstName = extractFirstName(profile?.name);
  const courses = await resolveStudentCourses(supabaseAdmin, profile);
  const recentTemplateKeys = recentLogs.map((l) => l.template_key).filter(Boolean);
  const recentQuestionIds = recentLogs.map((l) => l.question_id).filter(Boolean);

  let weakTopics = [];
  try {
    const { data: wt } = await supabaseAdmin
      .from('user_weak_topics')
      .select('topic, mastery, course')
      .eq('user_id', profile.id)
      .order('mastery', { ascending: true })
      .limit(5);
    weakTopics = wt || [];
  } catch {}

  const notifId = crypto.randomUUID();
  const primaryCourse =
    (weakTopics[0]?.course && courses.find((c) => c.course_name === weakTopics[0].course)) ||
    courses[0] ||
    null;

  // Prefer a real question challenge for habit_challenge or afternoon_quiz when enabled
  const shouldTryQuestion =
    prefs.quiz_challenges_enabled &&
    (slot === 'habit_challenge' || slot === 'afternoon_quiz' || slot === 'evening_reflect');

  if (shouldTryQuestion) {
    const q = await selectEngagingQuestion(supabaseAdmin, {
      userId: profile.id,
      courses,
      weakTopics,
      recentQuestionIds,
    });

    if (q) {
      const questionPreview = cleanQuestionPreview(q.question, 135);
      const { templateKey, title, body } = pickRotatedTemplate('question_challenge', recentTemplateKeys, {
        firstName,
        course: q.course || primaryCourse?.course_name || '',
        topic: q.topic || '',
        questionPreview,
      });

      const deepLink = `/quiz?courseId=${encodeURIComponent(q.course_id || '')}&questionId=${encodeURIComponent(q.id)}&topic=${encodeURIComponent(q.topic || '')}&notifId=${encodeURIComponent(notifId)}`;

      return {
        notifId,
        category: 'question_challenge',
        templateKey,
        title,
        body,
        questionId: q.id,
        courseId: q.course_id || null,
        topic: q.topic || null,
        deepLink,
        ctaLabel: 'Answer now',
      };
    }
  }

  // If student has a weak topic and we're in afternoon/habit slot, use a weak-topic nudge
  if (weakTopics.length > 0 && (slot === 'habit_challenge' || slot === 'afternoon_quiz')) {
    const wt = weakTopics[0];
    const matchedCourse = courses.find((c) => c.course_name === wt.course) || primaryCourse;
    const { templateKey, title, body } = pickRotatedTemplate('weak_topic', recentTemplateKeys, {
      firstName,
      course: wt.course || matchedCourse?.course_name || '',
      topic: wt.topic,
    });

    const deepLink = matchedCourse?.id
      ? `/quiz?courseId=${encodeURIComponent(matchedCourse.id)}&topic=${encodeURIComponent(wt.topic)}&notifId=${encodeURIComponent(notifId)}`
      : `/quiz?notifId=${encodeURIComponent(notifId)}`;

    return {
      notifId,
      category: 'weak_topic',
      templateKey,
      title,
      body,
      questionId: null,
      courseId: matchedCourse?.id || null,
      topic: wt.topic,
      deepLink,
      ctaLabel: 'Practise now',
    };
  }

  // Otherwise use the slot's personality-driven study companion template
  const category = slot === 'habit_challenge' ? 'afternoon_quiz' : slot;
  const { templateKey, title, body } = pickRotatedTemplate(category, recentTemplateKeys, {
    firstName,
    course: primaryCourse?.course_name || '',
    streak: profile?.streak || 0,
  });

  const deepLink =
    category === 'morning_plan'
      ? `/papers?notifId=${encodeURIComponent(notifId)}`
      : primaryCourse?.id
        ? `/quiz?courseId=${encodeURIComponent(primaryCourse.id)}&notifId=${encodeURIComponent(notifId)}`
        : `/?notifId=${encodeURIComponent(notifId)}`;

  return {
    notifId,
    category,
    templateKey,
    title,
    body,
    questionId: null,
    courseId: primaryCourse?.id || null,
    topic: null,
    deepLink,
    ctaLabel: category === 'inactive_nudge' ? 'Open StudyHub' : 'Start 5-min study',
  };
}

// ----------------------------------------------------------------------------
// Batch Engagement Scheduler
// ----------------------------------------------------------------------------

async function runEngagementScheduler({ admin, supabaseAdmin, dryRun = false, targetUserId = null }) {
  const summary = {
    evaluated: 0,
    eligible: 0,
    sent: 0,
    failed: 0,
    skippedReasons: {},
    previews: [],
  };

  try {
    let tokenQuery = supabaseAdmin.from('fcm_tokens').select('token, uid');
    if (targetUserId) tokenQuery = tokenQuery.eq('uid', targetUserId);
    const { data: tokenRows, error: tokenErr } = await tokenQuery;
    if (tokenErr || !tokenRows?.length) {
      return { ...summary, message: 'No FCM tokens found' };
    }

    const tokensByUid = new Map();
    for (const row of tokenRows) {
      if (!row.uid || !row.token) continue;
      if (!tokensByUid.has(row.uid)) tokensByUid.set(row.uid, []);
      tokensByUid.get(row.uid).push(row.token);
    }

    const uids = [...tokensByUid.keys()];
    if (!uids.length) return { ...summary, message: 'No user-linked FCM tokens' };

    const { data: profiles } = await supabaseAdmin
      .from('profiles')
      .select('id, name, program, program_id, semester, streak, last_active')
      .in('id', uids);

    const now = new Date();
    for (const profile of profiles || []) {
      summary.evaluated++;
      const prefs = await getUserPreferences(supabaseAdmin, profile.id);
      const recentLogs = await getRecentNotificationLogs(supabaseAdmin, profile.id, 14);
      const decision = evaluateUserEligibility({ profile, prefs, recentLogs, now });

      if (!decision.eligible) {
        summary.skippedReasons[decision.reason] = (summary.skippedReasons[decision.reason] || 0) + 1;
        continue;
      }

      summary.eligible++;
      const payload = await buildNotificationForUser({
        supabaseAdmin,
        profile,
        prefs,
        recentLogs,
        slot: decision.slot,
      });

      if (dryRun) {
        summary.previews.push({
          userId: profile.id,
          name: profile.name,
          localHour: decision.localHour,
          slot: decision.slot,
          ...payload,
        });
        continue;
      }

      const fcmRes = await sendFcmToTokens({
        admin,
        supabaseAdmin,
        tokens: tokensByUid.get(profile.id),
        title: payload.title,
        body: payload.body,
        data: {
          type: payload.category,
          notifId: payload.notifId,
          questionId: payload.questionId || '',
          courseId: payload.courseId || '',
          topic: payload.topic || '',
          ctaLabel: payload.ctaLabel,
          url: payload.deepLink,
        },
      });

      const status = fcmRes.successCount > 0 ? 'sent' : 'failed';
      if (status === 'sent') summary.sent++;
      else summary.failed++;

      await recordNotificationLog(supabaseAdmin, {
        id: payload.notifId,
        user_id: profile.id,
        category: payload.category,
        template_key: payload.templateKey,
        title: payload.title,
        body: payload.body,
        question_id: payload.questionId,
        course_id: payload.courseId,
        topic: payload.topic,
        deep_link: payload.deepLink,
        status,
        error_code: fcmRes.errorCode,
        fcm_message_id: fcmRes.messageId,
      });
    }

    return summary;
  } catch (err) {
    console.error('[runEngagementScheduler] error:', err);
    return { ...summary, error: err.message };
  }
}

// ----------------------------------------------------------------------------
// Metrics & Analytics Aggregation
// ----------------------------------------------------------------------------

async function getNotificationMetrics(supabaseAdmin, days = 30) {
  const since = new Date(Date.now() - days * 86400 * 1000).toISOString();

  let logs = [];
  try {
    const { data } = await supabaseAdmin
      .from('notification_logs')
      .select('id, user_id, category, status, sent_at, opened_at, quiz_started_at, quiz_completed_at, study_session_at')
      .gte('sent_at', since);
    logs = data || [];
  } catch {}

  const totalAttempted = logs.length;
  const delivered = logs.filter((l) => l.status === 'sent').length;
  const opened = logs.filter((l) => l.opened_at).length;
  const quizAttempts = logs.filter((l) => l.quiz_started_at).length;
  const quizCompletions = logs.filter((l) => l.quiz_completed_at).length;
  const studySessions = logs.filter((l) => l.study_session_at || l.quiz_started_at).length;

  // Opt-out rate & retention from preferences / profiles
  let optOutRate = 0;
  try {
    const { count: totalPrefs } = await supabaseAdmin
      .from('notification_preferences')
      .select('*', { count: 'exact', head: true });
    const { count: optedOut } = await supabaseAdmin
      .from('notification_preferences')
      .select('*', { count: 'exact', head: true })
      .eq('enabled', false);
    if (totalPrefs > 0) optOutRate = Math.round(((optedOut || 0) / totalPrefs) * 1000) / 10;
  } catch {}

  let retention7d = 0;
  let retention30d = 0;
  try {
    const { count: totalUsers } = await supabaseAdmin
      .from('profiles')
      .select('*', { count: 'exact', head: true });
    const d7 = new Date(Date.now() - 7 * 86400 * 1000).toISOString();
    const d30 = new Date(Date.now() - 30 * 86400 * 1000).toISOString();
    const { count: active7 } = await supabaseAdmin
      .from('profiles')
      .select('*', { count: 'exact', head: true })
      .gte('last_active', d7);
    const { count: active30 } = await supabaseAdmin
      .from('profiles')
      .select('*', { count: 'exact', head: true })
      .gte('last_active', d30);
    if (totalUsers > 0) {
      retention7d = Math.round(((active7 || 0) / totalUsers) * 1000) / 10;
      retention30d = Math.round(((active30 || 0) / totalUsers) * 1000) / 10;
    }
  } catch {}

  const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : 0);

  return {
    windowDays: days,
    totalAttempted,
    delivered,
    deliveryRate: pct(delivered, totalAttempted),
    opened,
    openRate: pct(opened, delivered),
    returnToAppRate: pct(opened, delivered),
    quizAttempts,
    quizAttemptRate: pct(quizAttempts, opened || delivered),
    quizCompletions,
    studySessionsAfterOpen: studySessions,
    studySessionRate: pct(studySessions, opened || delivered),
    retention7d,
    retention30d,
    optOutRate,
  };
}

module.exports = {
  DEFAULT_PREFS,
  extractFirstName,
  getLocalHour,
  getLocalDateKey,
  isWithinQuietHours,
  cleanQuestionPreview,
  isSelfContainedQuestion,
  computePeakStudyHour,
  pickRotatedTemplate,
  resolveStudentCourses,
  selectEngagingQuestion,
  getUserPreferences,
  getRecentNotificationLogs,
  recordNotificationLog,
  sendFcmToTokens,
  evaluateUserEligibility,
  buildNotificationForUser,
  runEngagementScheduler,
  getNotificationMetrics,
};
