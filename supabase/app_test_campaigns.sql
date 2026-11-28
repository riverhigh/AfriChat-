-- ============================================================
-- AGC TestMyApp / DevLaunch — Closed Testing & TestFlight Hub
-- Run in Supabase Dashboard -> SQL Editor
-- ============================================================

create table if not exists public.app_test_campaigns (
  id uuid default gen_random_uuid() primary key,
  developer_id uuid references auth.users(id),
  developer_phone text not null,
  developer_name text not null,
  app_name text not null,
  package_id text,
  short_description text not null,
  testing_focus text,
  platform text not null check (platform in ('android_play', 'ios_testflight')),
  funding_mode text not null default 'escrow' check (funding_mode in ('escrow', 'credit_swap')),
  google_group_url text,
  collect_tester_emails boolean not null default true,
  opt_in_url text not null,
  required_testers integer not null default 15, -- Buffer above Google's 12 minimum
  duration_days integer not null default 14,
  reward_per_tester numeric not null default 0, -- 0 if using credit swap
  total_escrow_locked numeric not null default 0,
  remaining_escrow numeric not null default 0,
  credits_spent integer not null default 0,
  currency text not null default 'NGN',
  status text not null default 'recruiting' check (status in ('recruiting', 'in_progress', 'completed', 'closed')),
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create table if not exists public.app_test_enrollments (
  id uuid default gen_random_uuid() primary key,
  campaign_id uuid references public.app_test_campaigns(id) on delete cascade not null,
  tester_id uuid references auth.users(id),
  tester_phone text not null,
  tester_name text not null,
  tester_store_email text not null, -- Gmail for Play Store, Apple ID for TestFlight
  device_os text not null check (device_os in ('android', 'ios')),
  device_model text not null,
  days_completed integer not null default 0,
  last_checkin_at timestamp with time zone,
  feedback_summary text,
  payout_status text not null default 'locked' check (payout_status in ('locked', 'released', 'forfeited')),
  payout_amount numeric not null default 0,
  payout_reference text,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null,
  unique(campaign_id, tester_phone)
);

create table if not exists public.app_test_checkins (
  id uuid default gen_random_uuid() primary key,
  enrollment_id uuid references public.app_test_enrollments(id) on delete cascade not null,
  campaign_id uuid references public.app_test_campaigns(id) on delete cascade not null,
  day_number integer not null,
  prompt_question text,
  prompt_answer text,
  screenshot_url text,
  device_model text,
  created_at timestamp with time zone default timezone('utc'::text, now()) not null
);

create table if not exists public.app_test_credits (
  phone_key text primary key,
  credits_balance integer not null default 0,
  total_earned integer not null default 0,
  total_spent integer not null default 0,
  updated_at timestamp with time zone default timezone('utc'::text, now()) not null
);

alter table public.app_test_campaigns enable row level security;
alter table public.app_test_enrollments enable row level security;
alter table public.app_test_checkins enable row level security;
alter table public.app_test_credits enable row level security;

create policy "Public read active test campaigns"
  on public.app_test_campaigns for select using (true);

create policy "Devs manage own campaigns"
  on public.app_test_campaigns for all using (auth.uid() = developer_id);

create policy "Testers manage own enrollments"
  on public.app_test_enrollments for all using (auth.uid() = tester_id);

create policy "Public read checkins for own campaign or tester"
  on public.app_test_checkins for select using (true);
