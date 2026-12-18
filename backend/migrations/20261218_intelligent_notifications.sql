-- ============================================================================
-- Migration: 20261218_intelligent_notifications.sql
-- Description:
--   Intelligent Student Engagement & Retention Notification System
--   1. notification_preferences: per-user schedule, quiet hours, timezone,
--      frequency cap, and learned study habit hours.
--   2. notification_logs: delivery, open, quiz conversion, duplicate &
--      message-rotation tracking.
--   3. fcm_tokens: ensure updated_at & platform metadata exist.
-- ============================================================================

-- 1. User Notification Preferences & Learned Study Habits
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT true,
  morning_enabled boolean NOT NULL DEFAULT true,
  afternoon_enabled boolean NOT NULL DEFAULT true,
  evening_enabled boolean NOT NULL DEFAULT true,
  inactive_enabled boolean NOT NULL DEFAULT true,
  quiz_challenges_enabled boolean NOT NULL DEFAULT true,
  quiet_hours_start integer NOT NULL DEFAULT 22 CHECK (quiet_hours_start >= 0 AND quiet_hours_start <= 23),
  quiet_hours_end integer NOT NULL DEFAULT 7 CHECK (quiet_hours_end >= 0 AND quiet_hours_end <= 23),
  timezone text NOT NULL DEFAULT 'Africa/Blantyre',
  max_per_day integer NOT NULL DEFAULT 2 CHECK (max_per_day >= 1 AND max_per_day <= 5),
  preferred_study_hour integer CHECK (preferred_study_hour IS NULL OR (preferred_study_hour >= 0 AND preferred_study_hour <= 23)),
  activity_hours jsonb NOT NULL DEFAULT '{}'::jsonb,
  last_session_ended_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users can view own notification preferences"
  ON public.notification_preferences FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can upsert own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users can upsert own notification preferences"
  ON public.notification_preferences FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own notification preferences" ON public.notification_preferences;
CREATE POLICY "Users can update own notification preferences"
  ON public.notification_preferences FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

-- 2. Notification Delivery, Rotation & Engagement Tracking Logs
CREATE TABLE IF NOT EXISTS public.notification_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  category text NOT NULL,
  template_key text,
  title text NOT NULL,
  body text NOT NULL,
  question_id uuid,
  course_id integer,
  topic text,
  deep_link text,
  status text NOT NULL DEFAULT 'sent',
  error_code text,
  fcm_message_id text,
  sent_at timestamptz NOT NULL DEFAULT now(),
  opened_at timestamptz,
  quiz_started_at timestamptz,
  quiz_completed_at timestamptz,
  study_session_at timestamptz
);

CREATE INDEX IF NOT EXISTS idx_notification_logs_user_sent
  ON public.notification_logs (user_id, sent_at DESC);

CREATE INDEX IF NOT EXISTS idx_notification_logs_category_sent
  ON public.notification_logs (category, sent_at DESC);

CREATE INDEX IF NOT EXISTS idx_notification_logs_question
  ON public.notification_logs (user_id, question_id)
  WHERE question_id IS NOT NULL;

ALTER TABLE public.notification_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own notification logs" ON public.notification_logs;
CREATE POLICY "Users can view own notification logs"
  ON public.notification_logs FOR SELECT
  USING (auth.uid() = user_id);

-- 3. Ensure fcm_tokens has updated_at & platform columns
ALTER TABLE public.fcm_tokens
  ADD COLUMN IF NOT EXISTS updated_at timestamptz DEFAULT now(),
  ADD COLUMN IF NOT EXISTS platform text DEFAULT 'unknown';
