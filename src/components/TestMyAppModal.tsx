import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  X,
  Rocket,
  Smartphone,
  Apple,
  ShieldCheck,
  Coins,
  Zap,
  Users,
  CheckCircle2,
  Clock,
  AlertCircle,
  ExternalLink,
  Upload,
  Copy,
  Check,
  Download,
  FileText,
  Search,
  RefreshCw,
  Wallet,
  ZoomIn,
  Undo2,
  Trash2,
  Sparkles,
  Calendar,
  Info,
  Mail,
} from 'lucide-react';
import { useApp, phonesMatch } from '../context/AppContext';
import {
  AppTestCampaign,
  AppTestDeviceOs,
  AppTestFundingMode,
  AppTestPlatform,
} from '../types';
import { getSocket } from '../services/socket';
import { compressImageToBudget } from '../utils/imageUtils';
import { safeLocalStorage } from '../utils/safeStorage';

type HubTab = 'explore' | 'testing' | 'create' | 'my_apps';

interface DevCreditState {
  phoneKey: string;
  creditsBalance: number;
  totalEarned: number;
  totalSpent: number;
  updatedAt: string;
}

interface PlayConsoleExportData {
  appName: string;
  packageId?: string;
  platform: AppTestPlatform;
  durationDays: number;
  requiredTesters: number;
  totalEnrolled: number;
  activeRetained: number;
  completedCount: number;
  forfeitedCount: number;
  totalCheckins: number;
  devicesTested: { model: string; count: number }[];
  feedbackCount: number;
  textReport: string;
}

const DEFAULT_PROMPTS = [
  'Open the app for 60s and check if the main screen loads cleanly without lag.',
  'Test sign-in or onboarding navigation — did every button respond smoothly?',
  'Try switching tabs or opening a detail view. Any layout clipping on your screen?',
  'Check dark/light readability and font contrast on your device.',
  'Test offline or slow-network handling briefly and report any frozen spinners.',
  'Verify forms, inputs, or search behavior — any keyboard overlap issues?',
  'Check notifications, audio/media, or share sheet responsiveness.',
  'Mid-run stability check: any crashes, ANRs, or unexpected logouts?',
  'Test scrolling performance on lists/feeds with your phone.',
  'Verify back-button / gesture navigation across sub-screens.',
  'Check battery/memory behavior after a 2-minute active session.',
  'Test edge cases (empty fields, rapid taps, orientation/resize).',
  'Review overall polish: what feels confusing or slow to a first-time user?',
  'Final Day 14 sign-off: would you recommend this build for production release?',
];

function detectDefaultDeviceOs(): AppTestDeviceOs {
  if (typeof navigator === 'undefined') return 'android';
  const ua = navigator.userAgent || '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  return 'android';
}

function getSafeUrl(raw?: string): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.toString();
    return null;
  } catch {
    return null;
  }
}

export const TestMyAppModal: React.FC = () => {
  const {
    isTestMyAppModalOpen,
    setIsTestMyAppModalOpen,
    currentUser,
    wallet,
    refreshWalletFromServer,
    setIsWalletModalOpen,
  } = useApp();

  const [activeTab, setActiveTab] = useState<HubTab>('explore');
  const [campaigns, setCampaigns] = useState<AppTestCampaign[]>([]);
  const [myCredits, setMyCredits] = useState<DevCreditState>({
    phoneKey: '',
    creditsBalance: 0,
    totalEarned: 0,
    totalSpent: 0,
    updatedAt: '',
  });
  const [loading, setLoading] = useState(false);
  const [notice, setNotice] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);

  // Device profile tag (gates iOS TestFlight vs Android Play Closed Test)
  const devicePrefKey = `AGC_devlaunch_os_${currentUser?.id || 'guest'}`;
  const [deviceOs, setDeviceOs] = useState<AppTestDeviceOs>(() => {
    const saved = safeLocalStorage.getItem(devicePrefKey);
    if (saved === 'ios' || saved === 'android') return saved;
    return detectDefaultDeviceOs();
  });

  // Explore filters
  const [platformFilter, setPlatformFilter] = useState<'all' | AppTestPlatform>('all');
  const [fundingFilter, setFundingFilter] = useState<'all' | AppTestFundingMode>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Enrollment drawer state
  const [enrollingCampaignId, setEnrollingCampaignId] = useState<string | null>(null);
  const [enrollEmail, setEnrollEmail] = useState('');
  const [enrollDeviceModel, setEnrollDeviceModel] = useState(() =>
    detectDefaultDeviceOs() === 'ios' ? 'iPhone 14' : 'Tecno Camon 30'
  );
  const [enrollBusyId, setEnrollBusyId] = useState<string | null>(null);

  // Daily 10-sec check-in state
  const [checkinCampaignId, setCheckinCampaignId] = useState<string | null>(null);
  const [checkinAnswer, setCheckinAnswer] = useState('');
  const [checkinScreenshot, setCheckinScreenshot] = useState('');
  const [compressingImg, setCompressingImg] = useState(false);
  const [checkinBusyId, setCheckinBusyId] = useState<string | null>(null);
  const [confirmDropCampaignId, setConfirmDropCampaignId] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Create campaign form state
  const [createPlatform, setCreatePlatform] = useState<AppTestPlatform>('android_play');
  const [createFundingMode, setCreateFundingMode] = useState<AppTestFundingMode>('escrow');
  const [createAppName, setCreateAppName] = useState('');
  const [createPackageId, setCreatePackageId] = useState('');
  const [createDescription, setCreateDescription] = useState('');
  const [createFocus, setCreateFocus] = useState('');
  const [createGroupUrl, setCreateGroupUrl] = useState('');
  const [createCollectEmails, setCreateCollectEmails] = useState(true);
  const [createOptInUrl, setCreateOptInUrl] = useState('');
  const [createTestersCount, setCreateTestersCount] = useState<number>(15);
  const [createDurationDays, setCreateDurationDays] = useState<number>(14);
  const [createRewardPerTester, setCreateRewardPerTester] = useState<number>(1000);
  const [creating, setCreating] = useState(false);

  // Developer console state
  const [expandedDevCampaignId, setExpandedDevCampaignId] = useState<string | null>(null);
  const [exportModalData, setExportModalData] = useState<PlayConsoleExportData | null>(null);
  const [exportBusyId, setExportBusyId] = useState<string | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);
  const [copiedEmailsId, setCopiedEmailsId] = useState<string | null>(null);
  const [confirmCloseId, setConfirmCloseId] = useState<string | null>(null);
  const [closingId, setClosingId] = useState<string | null>(null);
  const [lightboxImage, setLightboxImage] = useState<string | null>(null);

  const sessionHeaders = useCallback((): Record<string, string> => {
    const token = safeLocalStorage.getItem('AGC_session_token') || '';
    return {
      'Content-Type': 'application/json',
      ...(token ? { 'x-session-token': token } : {}),
    };
  }, []);

  const showNotice = useCallback((text: string, tone: 'ok' | 'err' = 'ok') => {
    setNotice({ text, tone });
    setTimeout(() => {
      setNotice((prev) => (prev?.text === text ? null : prev));
    }, 5000);
  }, []);

  const switchDeviceOs = (nextOs: AppTestDeviceOs) => {
    setDeviceOs(nextOs);
    safeLocalStorage.setItem(devicePrefKey, nextOs);
    setEnrollDeviceModel(nextOs === 'ios' ? 'iPhone 14' : 'Tecno Camon 30');
    showNotice(
      nextOs === 'ios'
        ? 'Active device profile set to iPhone / iPad (iOS). TestFlight slots unlocked.'
        : 'Active device profile set to Android. Google Play closed test slots unlocked.',
      'ok'
    );
  };

  const fetchCampaigns = useCallback(async () => {
    setLoading(true);
    try {
      const phone = encodeURIComponent(currentUser?.phoneNumber || '');
      const res = await fetch(`/api/app-tests?viewerPhone=${phone}`);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data?.campaigns)) {
          setCampaigns(data.campaigns);
        }
        if (data?.myCredits) {
          setMyCredits(data.myCredits);
        }
      }
    } catch (_) {
    } finally {
      setLoading(false);
    }
  }, [currentUser?.phoneNumber]);

  useEffect(() => {
    if (!isTestMyAppModalOpen) return;
    fetchCampaigns();
    void refreshWalletFromServer();
    const socket = getSocket();
    const onUpdated = () => {
      fetchCampaigns();
    };
    socket?.on('app_tests_updated', onUpdated);
    return () => {
      socket?.off('app_tests_updated', onUpdated);
    };
  }, [isTestMyAppModalOpen, fetchCampaigns, refreshWalletFromServer]);

  const myEnrolledCampaigns = useMemo(
    () => campaigns.filter((c) => Boolean(c.myEnrollment)),
    [campaigns]
  );

  const myCreatedCampaigns = useMemo(() => {
    if (!currentUser?.phoneNumber) return [];
    return campaigns.filter((c) => phonesMatch(c.developerPhone, currentUser.phoneNumber));
  }, [campaigns, currentUser?.phoneNumber]);

  const filteredExploreCampaigns = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return campaigns.filter((c) => {
      if (c.status === 'closed') return false;
      if (platformFilter !== 'all' && c.platform !== platformFilter) return false;
      if (fundingFilter !== 'all' && c.fundingMode !== fundingFilter) return false;
      if (!q) return true;
      return (
        c.appName.toLowerCase().includes(q) ||
        c.shortDescription.toLowerCase().includes(q) ||
        (c.packageId || '').toLowerCase().includes(q) ||
        c.developerName.toLowerCase().includes(q)
      );
    });
  }, [campaigns, platformFilter, fundingFilter, searchQuery]);

  const handleOpenEnroll = (c: AppTestCampaign) => {
    if (enrollingCampaignId === c.id) {
      setEnrollingCampaignId(null);
      return;
    }
    setEnrollingCampaignId(c.id);
    setEnrollEmail(currentUser?.email || '');
    setEnrollDeviceModel(c.platform === 'ios_testflight' ? 'iPhone 14' : 'Tecno Camon 30');
  };

  const handleClaimSlot = async (c: AppTestCampaign) => {
    if (!currentUser?.phoneNumber) {
      showNotice('Please sign in with your phone number first.', 'err');
      return;
    }
    const reqOs: AppTestDeviceOs = c.platform === 'ios_testflight' ? 'ios' : 'android';
    if (deviceOs !== reqOs) {
      showNotice(
        reqOs === 'ios'
          ? 'Switch your active device profile to iPhone / iPad (iOS) in the header to claim TestFlight spots.'
          : 'Switch your active device profile to Android in the header to join Google Play tests.',
        'err'
      );
      return;
    }
    const cleanEmail = enrollEmail.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      showNotice(
        reqOs === 'android'
          ? 'Enter a valid Gmail address linked to Google Play Store.'
          : 'Enter a valid Apple ID email for TestFlight.',
        'err'
      );
      return;
    }
    if (enrollDeviceModel.trim().length < 2) {
      showNotice('Enter your device model (e.g. Samsung Galaxy A54 or iPhone 14).', 'err');
      return;
    }

    setEnrollBusyId(c.id);
    try {
      const res = await fetch(`/api/app-tests/${encodeURIComponent(c.id)}/enroll`, {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({
          testerPhone: currentUser.phoneNumber,
          testerName: currentUser.fullName || 'AGC Tester',
          testerAvatar: currentUser.avatarUrl,
          testerStoreEmail: cleanEmail,
          deviceOs,
          deviceModel: enrollDeviceModel.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        showNotice(data?.message || 'Could not claim tester slot.', 'err');
        return;
      }
      showNotice(data.message || 'Tester slot claimed!', 'ok');
      setEnrollingCampaignId(null);
      await fetchCampaigns();
      setCheckinCampaignId(c.id);
      setActiveTab('testing');
    } catch (_) {
      showNotice('Network error while enrolling.', 'err');
    } finally {
      setEnrollBusyId(null);
    }
  };

  const handleScreenshotPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      showNotice('Select a PNG, JPG, or WebP screenshot.', 'err');
      return;
    }
    setCompressingImg(true);
    try {
      const compressed = await compressImageToBudget(file, {
        maxDimension: 900,
        minDimension: 360,
        maxBytes: 110 * 1024,
        initialQuality: 0.74,
        minQuality: 0.35,
      });
      setCheckinScreenshot(compressed);
    } catch (_) {
      showNotice('Could not compress screenshot. Try another image.', 'err');
    } finally {
      setCompressingImg(false);
      e.target.value = '';
    }
  };

  const handleLogDailyCheckin = async (c: AppTestCampaign) => {
    if (!currentUser?.phoneNumber) return;
    if (!checkinScreenshot && checkinAnswer.trim().length < 4) {
      showNotice('Attach a quick app screenshot OR answer today\'s prompt (min 4 chars).', 'err');
      return;
    }
    setCheckinBusyId(c.id);
    try {
      const res = await fetch(`/api/app-tests/${encodeURIComponent(c.id)}/checkin`, {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({
          testerPhone: currentUser.phoneNumber,
          promptAnswer: checkinAnswer.trim(),
          screenshotUrl: checkinScreenshot || undefined,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        showNotice(data?.message || 'Unable to log daily check-in.', 'err');
        return;
      }
      showNotice(data.message || 'Check-in logged!', 'ok');
      setCheckinAnswer('');
      setCheckinScreenshot('');
      setCheckinCampaignId(null);
      await Promise.all([fetchCampaigns(), refreshWalletFromServer()]);
    } catch (_) {
      showNotice('Network error logging check-in.', 'err');
    } finally {
      setCheckinBusyId(null);
    }
  };

  const handleForfeitSlot = async (c: AppTestCampaign, targetEnrollmentId?: string) => {
    if (!currentUser?.phoneNumber) return;
    try {
      const res = await fetch(`/api/app-tests/${encodeURIComponent(c.id)}/forfeit`, {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({
          actorPhone: currentUser.phoneNumber,
          targetEnrollmentId,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        showNotice(data?.message || 'Unable to forfeit slot.', 'err');
        return;
      }
      showNotice(data.message || 'Slot forfeited and reopened.', 'ok');
      setConfirmDropCampaignId(null);
      await fetchCampaigns();
    } catch (_) {
      showNotice('Network error while forfeiting slot.', 'err');
    }
  };

  const totalEscrowRequired =
    createFundingMode === 'escrow'
      ? Math.max(0, createTestersCount) * Math.max(0, createRewardPerTester)
      : 0;
  const availableBal = Number(wallet?.availableBalance || 0);

  const handleCreateCampaign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!currentUser?.phoneNumber) {
      showNotice('Sign in with your phone number to launch a campaign.', 'err');
      return;
    }
    if (!createAppName.trim() || createDescription.trim().length < 10) {
      showNotice('Enter your App Name and a short description (min 10 chars).', 'err');
      return;
    }
    if (!getSafeUrl(createOptInUrl)) {
      showNotice(
        createPlatform === 'android_play'
          ? 'Enter a valid Google Play Closed Testing opt-in URL (https://play.google.com/apps/testing/...).'
          : 'Enter a valid TestFlight Public Link (https://testflight.apple.com/join/...).',
        'err'
      );
      return;
    }
    if (createGroupUrl.trim() && !getSafeUrl(createGroupUrl)) {
      showNotice('Google Group URL must be a valid http/https link.', 'err');
      return;
    }
    if (createFundingMode === 'escrow' && availableBal < totalEscrowRequired) {
      showNotice(
        `Insufficient wallet balance. Need ₦${totalEscrowRequired.toLocaleString()}, available ₦${availableBal.toLocaleString()}.`,
        'err'
      );
      return;
    }
    if (createFundingMode === 'credit_swap' && myCredits.creditsBalance < createTestersCount) {
      showNotice(
        `Need ${createTestersCount} Test Credits (you have ${myCredits.creditsBalance}). Test other apps first or switch to Paid Escrow!`,
        'err'
      );
      return;
    }

    setCreating(true);
    try {
      const res = await fetch('/api/app-tests/create', {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({
          developerPhone: currentUser.phoneNumber,
          developerName: currentUser.fullName || 'Indie Developer',
          developerAvatar: currentUser.avatarUrl,
          appName: createAppName.trim(),
          packageId: createPackageId.trim() || undefined,
          shortDescription: createDescription.trim(),
          testingFocus: createFocus.trim() || undefined,
          platform: createPlatform,
          fundingMode: createFundingMode,
          googleGroupUrl: createPlatform === 'android_play' ? getSafeUrl(createGroupUrl) || undefined : undefined,
          collectTesterEmails: createCollectEmails,
          optInUrl: getSafeUrl(createOptInUrl),
          requiredTesters: createTestersCount,
          durationDays: createDurationDays,
          rewardPerTester: createFundingMode === 'escrow' ? createRewardPerTester : 0,
          currency: wallet?.currency || 'NGN',
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        showNotice(data?.message || 'Failed to launch test campaign.', 'err');
        return;
      }
      showNotice(data.message || 'App test campaign launched!', 'ok');
      setCreateAppName('');
      setCreatePackageId('');
      setCreateDescription('');
      setCreateFocus('');
      setCreateGroupUrl('');
      setCreateOptInUrl('');
      await Promise.all([fetchCampaigns(), refreshWalletFromServer()]);
      setActiveTab('my_apps');
    } catch (_) {
      showNotice('Network error while creating campaign.', 'err');
    } finally {
      setCreating(false);
    }
  };

  const handleExportPlayConsole = async (c: AppTestCampaign) => {
    if (!currentUser?.phoneNumber) return;
    setExportBusyId(c.id);
    try {
      const res = await fetch(
        `/api/app-tests/${encodeURIComponent(c.id)}/export?viewerPhone=${encodeURIComponent(currentUser.phoneNumber)}`,
        { headers: sessionHeaders() }
      );
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        showNotice(data?.message || 'Could not generate Play Console report.', 'err');
        return;
      }
      setExportModalData(data.exportData);
      setCopiedReport(false);
    } catch (_) {
      showNotice('Network error exporting report.', 'err');
    } finally {
      setExportBusyId(null);
    }
  };

  const handleCloseCampaign = async (c: AppTestCampaign) => {
    if (!currentUser?.phoneNumber) return;
    setClosingId(c.id);
    try {
      const res = await fetch(`/api/app-tests/${encodeURIComponent(c.id)}/close`, {
        method: 'POST',
        headers: sessionHeaders(),
        body: JSON.stringify({ actorPhone: currentUser.phoneNumber }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data?.success) {
        showNotice(data?.message || 'Unable to close campaign.', 'err');
        return;
      }
      showNotice(data.message || 'Campaign closed.', 'ok');
      setConfirmCloseId(null);
      await Promise.all([fetchCampaigns(), refreshWalletFromServer()]);
    } catch (_) {
      showNotice('Network error closing campaign.', 'err');
    } finally {
      setClosingId(null);
    }
  };

  const copyTesterEmails = (c: AppTestCampaign) => {
    const emails = (c.enrollments || [])
      .filter((e) => e.payoutStatus !== 'forfeited' && e.testerStoreEmail)
      .map((e) => e.testerStoreEmail)
      .join(', ');
    if (!emails) {
      showNotice('No active tester emails yet.', 'err');
      return;
    }
    navigator.clipboard?.writeText(emails).then(() => {
      setCopiedEmailsId(c.id);
      setTimeout(() => setCopiedEmailsId(null), 2500);
    });
  };

  const downloadExportTxt = () => {
    if (!exportModalData) return;
    const blob = new Blob([exportModalData.textReport], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${exportModalData.appName.replace(/[^a-z0-9]/gi, '_').toLowerCase()}_play_console_report.txt`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  if (!isTestMyAppModalOpen) return null;

  return (
    <div
      onClick={() => setIsTestMyAppModalOpen(false)}
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4 select-none"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-3xl bg-white dark:bg-[#110a1e] rounded-t-3xl sm:rounded-3xl shadow-2xl max-h-[92vh] flex flex-col overflow-hidden border border-purple-500/20 dark:border-purple-900/40"
      >
        {/* Mobile drag handle */}
        <div className="w-10 h-1 bg-slate-300 dark:bg-purple-900/60 rounded-full mx-auto my-2 shrink-0 sm:hidden" />

        {/* Header */}
        <div className="px-4 sm:px-5 py-4 bg-gradient-to-r from-[#1a0b38] via-[#271153] to-[#120829] border-b border-purple-500/25 text-white shrink-0">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-2xl bg-purple-500/20 border border-purple-400/35 flex items-center justify-center shrink-0">
                <Rocket className="w-5 h-5 text-amber-300" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-base text-white font-display truncate">
                    TestMyApp · DevLaunch
                  </h3>
                  <span className="hidden sm:inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-400/30">
                    Play Store &amp; TestFlight
                  </span>
                </div>
                <p className="text-[11px] text-purple-200/75 truncate">
                  14-Day Closed Testing · Escrow Bounties &amp; Karma Credit Swap
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {/* Credits Pill */}
              <div
                title="DevLaunch Test Credits (earn by testing apps, spend to list yours free)"
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-amber-500/15 border border-amber-400/30 text-xs font-mono tabular-nums text-amber-300 whitespace-nowrap"
              >
                <Zap className="w-3.5 h-3.5" />
                <span>{myCredits.creditsBalance} Cr</span>
              </div>

              {/* Wallet Pill */}
              <button
                type="button"
                onClick={() => {
                  setIsTestMyAppModalOpen(false);
                  setIsWalletModalOpen(true);
                }}
                className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-white/10 hover:bg-white/15 text-xs font-mono tabular-nums text-emerald-300 transition-colors whitespace-nowrap"
              >
                <Wallet className="w-3.5 h-3.5" />
                <span>₦{availableBal.toLocaleString()}</span>
              </button>

              <button
                type="button"
                onClick={fetchCampaigns}
                disabled={loading}
                aria-label="Refresh campaigns"
                className="p-2 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              </button>

              <button
                type="button"
                onClick={() => setIsTestMyAppModalOpen(false)}
                aria-label="Close TestMyApp"
                className="p-2 rounded-full text-white/70 hover:text-white hover:bg-white/10 transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
          </div>

          {/* Device Profile Selector Bar (Strict iPhone/iPad Gating for TestFlight) */}
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/25 border border-white/10 text-[11px]">
            <span className="text-purple-200/80 flex items-center gap-1.5">
              <Smartphone className="w-3.5 h-3.5 text-purple-300" />
              <span>Your Device Profile:</span>
            </span>
            <div className="flex items-center gap-1 bg-white/5 p-0.5 rounded-lg">
              <button
                type="button"
                onClick={() => switchDeviceOs('android')}
                className={`px-2.5 py-1 rounded-md font-bold flex items-center gap-1 transition-colors ${
                  deviceOs === 'android'
                    ? 'bg-emerald-600 text-white'
                    : 'text-purple-200/70 hover:text-white'
                }`}
              >
                <Smartphone className="w-3 h-3" />
                <span>Android</span>
              </button>
              <button
                type="button"
                onClick={() => switchDeviceOs('ios')}
                className={`px-2.5 py-1 rounded-md font-bold flex items-center gap-1 transition-colors ${
                  deviceOs === 'ios'
                    ? 'bg-sky-600 text-white'
                    : 'text-purple-200/70 hover:text-white'
                }`}
              >
                <Apple className="w-3 h-3" />
                <span>iPhone / iPad (iOS)</span>
              </button>
            </div>
          </div>

          {/* Segmented Navigation */}
          <div className="grid grid-cols-4 gap-1.5 mt-3 p-1 bg-black/30 rounded-xl border border-white/10">
            {[
              { id: 'explore' as const, label: `Explore (${campaigns.filter((c) => c.status !== 'closed').length})` },
              { id: 'testing' as const, label: `My Testing (${myEnrolledCampaigns.length})` },
              { id: 'create' as const, label: 'Launch App' },
              { id: 'my_apps' as const, label: `My Apps (${myCreatedCampaigns.length})` },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`py-2 px-2 rounded-lg text-[11px] sm:text-xs font-bold transition-colors whitespace-nowrap truncate ${
                  activeTab === tab.id
                    ? 'bg-purple-600 text-white shadow-sm'
                    : 'text-purple-200/75 hover:text-white'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        {/* Inline Feedback Banner */}
        {notice && (
          <div
            className={`mx-4 mt-3 px-3.5 py-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 border shrink-0 ${
              notice.tone === 'ok'
                ? 'bg-emerald-500/15 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                : 'bg-rose-500/15 border-rose-500/30 text-rose-700 dark:text-rose-300'
            }`}
          >
            {notice.tone === 'ok' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0" />
            )}
            <span className="flex-1">{notice.text}</span>
            <button type="button" onClick={() => setNotice(null)} className="opacity-70 hover:opacity-100">
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {/* ==================== TAB 1: EXPLORE ==================== */}
          {activeTab === 'explore' && (
            <div className="space-y-4">
              {/* Search + Platform & Funding Filters */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 pointer-events-none" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search apps, package IDs, or developers..."
                      className="w-full pl-9 pr-3 py-2.5 rounded-xl text-xs bg-slate-100 dark:bg-purple-950/30 border border-slate-200 dark:border-purple-900/40 text-slate-900 dark:text-white placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                    />
                  </div>
                  <button
                    type="button"
                    onClick={() => setActiveTab('create')}
                    className="px-3 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold whitespace-nowrap shrink-0 transition-colors"
                  >
                    + List App
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  {[
                    { id: 'all' as const, label: 'All Platforms' },
                    { id: 'android_play' as const, label: 'Android · Play Closed Test' },
                    { id: 'ios_testflight' as const, label: 'iOS · Apple TestFlight' },
                  ].map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => setPlatformFilter(p.id)}
                      className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        platformFilter === p.id
                          ? 'bg-purple-600 text-white'
                          : 'bg-slate-100 dark:bg-purple-950/30 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {p.label}
                    </button>
                  ))}

                  <div className="h-4 w-px bg-slate-200 dark:bg-purple-900/50 mx-1 hidden sm:block" />

                  {[
                    { id: 'all' as const, label: 'All Rewards' },
                    { id: 'escrow' as const, label: 'Paid Bounty (₦)' },
                    { id: 'credit_swap' as const, label: 'Credit Swap' },
                  ].map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setFundingFilter(f.id)}
                      className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                        fundingFilter === f.id
                          ? 'bg-emerald-600 text-white'
                          : 'bg-slate-100 dark:bg-purple-950/30 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {f.label}
                    </button>
                  ))}
                </div>
              </div>

              {loading && campaigns.length === 0 ? (
                <div className="space-y-3">
                  {[1, 2].map((n) => (
                    <div
                      key={n}
                      className="h-36 rounded-2xl bg-slate-100 dark:bg-purple-950/20 animate-pulse border border-slate-200 dark:border-purple-900/30"
                    />
                  ))}
                </div>
              ) : filteredExploreCampaigns.length === 0 ? (
                <div className="p-8 rounded-2xl border border-slate-200 dark:border-purple-900/40 bg-slate-50 dark:bg-purple-950/20 text-center space-y-3">
                  <Rocket className="w-8 h-8 text-purple-500 mx-auto" />
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    No Matching App Tests Found
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                    Recruit 15+ real testers for Google Play 14-day closed testing or iOS TestFlight via Escrow Bounties or Credit Swap.
                  </p>
                </div>
              ) : (
                <div className="space-y-3">
                  {filteredExploreCampaigns.map((c) => {
                    const isDev = Boolean(currentUser?.phoneNumber && phonesMatch(currentUser.phoneNumber, c.developerPhone));
                    const filledCount = (c.activeTestersCount || 0) + (c.completedTestersCount || 0);
                    const openSlots = Math.max(0, c.requiredTesters - filledCount);
                    const progressPct = Math.min(100, Math.round((filledCount / Math.max(1, c.requiredTesters)) * 100));
                    const isIos = c.platform === 'ios_testflight';
                    const requiredOs: AppTestDeviceOs = isIos ? 'ios' : 'android';
                    const osMismatch = deviceOs !== requiredOs;
                    const myEnr = c.myEnrollment;
                    const isEnrolling = enrollingCampaignId === c.id;
                    const safeGroupUrl = getSafeUrl(c.googleGroupUrl);
                    const safeOptInUrl = getSafeUrl(c.optInUrl);

                    return (
                      <div
                        key={c.id}
                        className="p-4 rounded-2xl border border-slate-200 dark:border-purple-900/40 bg-white dark:bg-[#170e29] space-y-3"
                      >
                        {/* Top row */}
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span
                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  isIos
                                    ? 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border border-sky-500/25'
                                    : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/25'
                                }`}
                              >
                                {isIos ? <Apple className="w-3 h-3" /> : <Smartphone className="w-3 h-3" />}
                                <span>{isIos ? 'Apple TestFlight (iOS Only)' : 'Google Play Closed Test'}</span>
                              </span>
                              <span className="px-2 py-0.5 rounded-md text-[10px] font-mono font-bold bg-purple-500/10 text-purple-700 dark:text-purple-300">
                                {c.durationDays} Days Streak
                              </span>
                              {c.forfeitedTestersCount > 0 && (
                                <span className="px-2 py-0.5 rounded-md text-[10px] font-semibold bg-amber-500/15 text-amber-700 dark:text-amber-300">
                                  {c.forfeitedTestersCount} backup slot{c.forfeitedTestersCount > 1 ? 's' : ''} reopened
                                </span>
                              )}
                            </div>

                            <h4 className="text-sm font-bold text-slate-900 dark:text-white leading-snug">
                              {c.appName}
                            </h4>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 flex flex-wrap items-center gap-2">
                              <span>By {c.developerName}</span>
                              {c.packageId && (
                                <>
                                  <span>·</span>
                                  <span className="font-mono">{c.packageId}</span>
                                </>
                              )}
                              <span>·</span>
                              <span className="font-mono tabular-nums">
                                {openSlots} of {c.requiredTesters} slots open
                              </span>
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            {c.fundingMode === 'escrow' ? (
                              <>
                                <div className="text-base font-extrabold text-emerald-600 dark:text-emerald-400 font-mono tabular-nums">
                                  +₦{c.rewardPerTester.toLocaleString()}
                                </div>
                                <div className="text-[10px] text-slate-400 font-mono">
                                  Escrow · Day {c.durationDays}/{c.durationDays}
                                </div>
                              </>
                            ) : (
                              <>
                                <div className="text-sm font-extrabold text-amber-600 dark:text-amber-400 font-mono flex items-center justify-end gap-1">
                                  <Zap className="w-3.5 h-3.5" />
                                  <span>+{c.durationDays + 2} Cr</span>
                                </div>
                                <div className="text-[10px] text-slate-400 font-mono">
                                  Karma Credit Swap
                                </div>
                              </>
                            )}
                          </div>
                        </div>

                        {/* Description & Focus */}
                        <p className="text-xs text-slate-700 dark:text-slate-300 leading-relaxed">
                          {c.shortDescription}
                        </p>
                        {c.testingFocus && (
                          <div className="px-3 py-2 rounded-xl bg-slate-50 dark:bg-purple-950/30 border border-slate-200/80 dark:border-purple-900/30 text-[11px] text-slate-600 dark:text-purple-200/90">
                            <strong className="font-semibold">Focus:</strong> {c.testingFocus}
                          </div>
                        )}

                        {/* Tester Buffer Progress */}
                        <div className="space-y-1">
                          <div className="h-1.5 w-full rounded-full bg-slate-100 dark:bg-purple-950/60 overflow-hidden">
                            <div
                              className="h-full bg-purple-600 dark:bg-purple-500 transition-all"
                              style={{ width: `${progressPct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
                            <span>
                              {c.activeTestersCount} active · {c.completedTestersCount} completed
                            </span>
                            {!isIos && c.requiredTesters > 12 && (
                              <span className="text-purple-600 dark:text-purple-300">
                                Google 12 min + {c.requiredTesters - 12} safety buffer
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Onboarding Links + Action Row */}
                        <div className="pt-2 border-t border-slate-100 dark:border-purple-900/30 flex flex-wrap items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {safeGroupUrl && (
                              <a
                                href={safeGroupUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-purple-950/50 hover:bg-slate-200 dark:hover:bg-purple-900/60 text-[11px] font-semibold text-slate-700 dark:text-purple-200"
                              >
                                <Users className="w-3 h-3" />
                                <span>1. Google Group</span>
                                <ExternalLink className="w-3 h-3" />
                              </a>
                            )}
                            {safeOptInUrl && (
                              <a
                                href={safeOptInUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-purple-950/50 hover:bg-slate-200 dark:hover:bg-purple-900/60 text-[11px] font-semibold text-slate-700 dark:text-purple-200"
                              >
                                <ExternalLink className="w-3 h-3" />
                                <span>{isIos ? 'TestFlight Link' : safeGroupUrl ? '2. Play Opt-In' : 'Play Opt-In'}</span>
                              </a>
                            )}
                          </div>

                          {isDev ? (
                            <button
                              type="button"
                              onClick={() => setActiveTab('my_apps')}
                              className="px-3.5 py-2 rounded-xl bg-purple-100 dark:bg-purple-900/40 text-purple-700 dark:text-purple-200 text-xs font-bold"
                            >
                              Your App · Manage
                            </button>
                          ) : myEnr && myEnr.payoutStatus !== 'forfeited' ? (
                            <button
                              type="button"
                              onClick={() => setActiveTab('testing')}
                              className="px-3.5 py-2 rounded-xl bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 text-xs font-bold flex items-center gap-1.5"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Enrolled · Day {myEnr.daysCompleted}/{c.durationDays}</span>
                            </button>
                          ) : openSlots <= 0 ? (
                            <span className="text-xs font-semibold text-slate-400">
                              Slots Full ({c.requiredTesters}/{c.requiredTesters})
                            </span>
                          ) : osMismatch ? (
                            <button
                              type="button"
                              onClick={() => switchDeviceOs(requiredOs)}
                              className="px-3 py-2 rounded-xl bg-amber-500/15 border border-amber-500/30 text-amber-700 dark:text-amber-300 text-[11px] font-bold"
                            >
                              {isIos ? 'iPhone/iPad Only · Switch Profile' : 'Android Only · Switch Profile'}
                            </button>
                          ) : (
                            <button
                              type="button"
                              onClick={() => handleOpenEnroll(c)}
                              className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition-colors"
                            >
                              {isEnrolling ? 'Cancel' : `Join ${c.durationDays}-Day Test`}
                            </button>
                          )}
                        </div>

                        {/* Inline Enrollment Drawer */}
                        {isEnrolling && !isDev && !osMismatch && (
                          <div className="pt-3 border-t border-slate-200 dark:border-purple-900/40 space-y-3">
                            <div className="p-2.5 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200/80 dark:border-purple-800/40 text-[11px] text-slate-700 dark:text-purple-100">
                              {isIos
                                ? 'Open the TestFlight link above on your iPhone/iPad, install the beta, then enter your Apple ID & device model below to lock your slot.'
                                : 'Join the Google Group (if provided), tap Play Opt-In, install the app, and enter the exact Gmail address you used on Google Play.'}
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <div className="space-y-1">
                                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                                  {isIos ? 'Apple ID Email (for TestFlight) *' : 'Google Play Gmail Address *'}
                                </label>
                                <input
                                  type="email"
                                  value={enrollEmail}
                                  onChange={(e) => setEnrollEmail(e.target.value)}
                                  placeholder={isIos ? 'name@icloud.com' : 'yourname@gmail.com'}
                                  className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-purple-950/40 border border-slate-200 dark:border-purple-800/50 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                                />
                              </div>

                              <div className="space-y-1">
                                <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                                  Device Model *
                                </label>
                                <input
                                  type="text"
                                  value={enrollDeviceModel}
                                  onChange={(e) => setEnrollDeviceModel(e.target.value)}
                                  placeholder={isIos ? 'e.g. iPhone 14 Pro' : 'e.g. Tecno Camon 30 / Samsung A54'}
                                  className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-purple-950/40 border border-slate-200 dark:border-purple-800/50 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                                />
                              </div>
                            </div>

                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                                Missing 2 consecutive daily check-ins forfeits your slot.
                              </span>
                              <button
                                type="button"
                                onClick={() => handleClaimSlot(c)}
                                disabled={enrollBusyId === c.id}
                                className="px-4 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap"
                              >
                                {enrollBusyId === c.id ? 'Locking Slot...' : 'Confirm & Lock Slot'}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ==================== TAB 2: MY TESTING (14-DAY CHECK-IN LOOP) ==================== */}
          {activeTab === 'testing' && (
            <div className="space-y-4">
              <div className="p-3.5 rounded-2xl bg-gradient-to-r from-purple-500/10 to-emerald-500/10 border border-purple-500/20 flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <ShieldCheck className="w-4 h-4 text-emerald-500" />
                    <span>14-Day Proof-of-Retention Anti-Cheat Loop</span>
                  </div>
                  <p className="text-[11px] text-slate-600 dark:text-slate-300">
                    Log a 10-second check-in once a day. Hit Day 14/14 to unlock instant AGC Wallet payouts or Test Credits.
                  </p>
                </div>
                <div className="text-right font-mono">
                  <div className="text-xs font-extrabold text-amber-600 dark:text-amber-300">
                    {myCredits.creditsBalance} Test Credits
                  </div>
                  <div className="text-[10px] text-slate-500 dark:text-slate-400">
                    {myCredits.totalEarned} earned lifetime
                  </div>
                </div>
              </div>

              {myEnrolledCampaigns.length === 0 ? (
                <div className="p-8 rounded-2xl border border-slate-200 dark:border-purple-900/40 bg-slate-50 dark:bg-purple-950/20 text-center space-y-3">
                  <Calendar className="w-8 h-8 text-purple-500 mx-auto" />
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    No Active Test Runs Yet
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                    Join an Android Closed Test or iOS TestFlight beta in Explore to start earning ₦ bounties and DevLaunch Test Credits.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('explore')}
                    className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold"
                  >
                    Browse Apps to Test
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {myEnrolledCampaigns.map((c) => {
                    const enr = c.myEnrollment!;
                    const pct = Math.min(100, Math.round((enr.daysCompleted / Math.max(1, c.durationDays)) * 100));
                    const nextDay = Math.min(c.durationDays, enr.daysCompleted + 1);
                    const prompts = c.dailyPrompts && c.dailyPrompts.length > 0 ? c.dailyPrompts : DEFAULT_PROMPTS;
                    const todayPrompt = prompts[(nextDay - 1) % prompts.length];
                    const isCheckingIn = checkinCampaignId === c.id;
                    const isCooldown = Boolean(enr.nextCheckinEligibleAt);
                    const hrsIdle = Number(enr.hoursSinceLastActivity || 0);
                    const isNearForfeit = enr.payoutStatus === 'locked' && hrsIdle >= 28;
                    const safeOptInUrl = getSafeUrl(c.optInUrl);

                    return (
                      <div
                        key={c.id}
                        className="p-4 rounded-2xl border border-slate-200 dark:border-purple-900/40 bg-white dark:bg-[#170e29] space-y-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-slate-900 dark:text-white">
                                {c.appName}
                              </span>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold ${
                                  enr.payoutStatus === 'released'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : enr.payoutStatus === 'forfeited'
                                    ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300'
                                    : 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                                }`}
                              >
                                {enr.payoutStatus === 'released'
                                  ? 'Completed & Released'
                                  : enr.payoutStatus === 'forfeited'
                                  ? 'Slot Forfeited'
                                  : `Day ${enr.daysCompleted} / ${c.durationDays}`}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                              {enr.testerStoreEmail} · {enr.deviceModel}
                            </div>
                          </div>

                          <div className="text-right shrink-0">
                            {c.fundingMode === 'escrow' ? (
                              <div className="text-sm font-extrabold text-emerald-600 dark:text-emerald-400 font-mono">
                                ₦{enr.payoutAmount.toLocaleString()}
                              </div>
                            ) : (
                              <div className="text-xs font-extrabold text-amber-600 dark:text-amber-300 font-mono">
                                +{enr.creditsEarned} Cr earned
                              </div>
                            )}
                          </div>
                        </div>

                        {/* 14-day progress bar */}
                        <div className="space-y-1.5">
                          <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-purple-950/60 overflow-hidden">
                            <div
                              className={`h-full transition-all ${
                                enr.payoutStatus === 'released'
                                  ? 'bg-emerald-500'
                                  : enr.payoutStatus === 'forfeited'
                                  ? 'bg-rose-500'
                                  : 'bg-gradient-to-r from-purple-600 to-indigo-500'
                              }`}
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                            <span>
                              {enr.daysCompleted} of {c.durationDays} days verified
                            </span>
                            {isNearForfeit && (
                              <span className="text-amber-600 dark:text-amber-400 font-bold">
                                ⚠ {Math.max(1, 48 - hrsIdle)}h left before 2-day miss forfeit
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Released Payout CTA (VTU Data/Airtime conversion) */}
                        {enr.payoutStatus === 'released' && (
                          <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 flex flex-wrap items-center justify-between gap-2">
                            <div className="text-xs text-emerald-800 dark:text-emerald-200 font-semibold">
                              {c.fundingMode === 'escrow'
                                ? `₦${enr.payoutAmount.toLocaleString()} credited to your AGC Wallet! Convert to MTN/Airtel data or withdraw anytime.`
                                : `14-Day streak complete! +${enr.creditsEarned} DevLaunch Test Credits earned.`}
                            </div>
                            {c.fundingMode === 'escrow' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setIsTestMyAppModalOpen(false);
                                  setIsWalletModalOpen(true);
                                }}
                                className="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap"
                              >
                                Buy Data / Open Wallet
                              </button>
                            )}
                          </div>
                        )}

                        {enr.payoutStatus === 'forfeited' && (
                          <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/25 text-xs text-rose-700 dark:text-rose-300">
                            {enr.forfeitedReason || 'Slot forfeited due to missed daily check-ins or early uninstall.'}
                          </div>
                        )}

                        {/* Active Check-In Action Row */}
                        {enr.payoutStatus === 'locked' && (
                          <div className="pt-2 border-t border-slate-100 dark:border-purple-900/30 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-2">
                              {safeOptInUrl && (
                                <a
                                  href={safeOptInUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-slate-100 dark:bg-purple-950/50 text-[11px] font-semibold text-slate-700 dark:text-purple-200"
                                >
                                  <ExternalLink className="w-3 h-3" />
                                  <span>Open Store Build</span>
                                </a>
                              )}

                              {confirmDropCampaignId === c.id ? (
                                <div className="flex items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() => handleForfeitSlot(c)}
                                    className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold"
                                  >
                                    Confirm Drop
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmDropCampaignId(null)}
                                    className="px-2 py-1.5 rounded-lg bg-slate-200 dark:bg-purple-950 text-[11px]"
                                  >
                                    Cancel
                                  </button>
                                </div>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => setConfirmDropCampaignId(c.id)}
                                  className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                                >
                                  Drop / Uninstalled
                                </button>
                              )}
                            </div>

                            {isCooldown ? (
                              <div className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-purple-950/40 text-slate-600 dark:text-purple-200 text-xs font-semibold">
                                <Clock className="w-3.5 h-3.5 text-amber-500" />
                                <span>
                                  Next check-in{' '}
                                  {new Date(enr.nextCheckinEligibleAt!).toLocaleTimeString([], {
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </span>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  if (isCheckingIn) {
                                    setCheckinCampaignId(null);
                                  } else {
                                    setCheckinCampaignId(c.id);
                                    setCheckinAnswer('');
                                    setCheckinScreenshot('');
                                  }
                                }}
                                className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold transition-colors"
                              >
                                {isCheckingIn ? 'Cancel Check-In' : `Log Day ${nextDay}/${c.durationDays}`}
                              </button>
                            )}
                          </div>
                        )}

                        {/* Daily 10-Second Check-In Form */}
                        {isCheckingIn && enr.payoutStatus === 'locked' && !isCooldown && (
                          <div className="pt-3 border-t border-slate-200 dark:border-purple-900/40 space-y-3">
                            <div className="p-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800/50 space-y-1">
                              <div className="text-[10px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-300">
                                Day {nextDay} Daily Prompt
                              </div>
                              <div className="text-xs font-semibold text-slate-900 dark:text-white">
                                {todayPrompt}
                              </div>
                            </div>

                            <textarea
                              rows={2}
                              value={checkinAnswer}
                              onChange={(e) => setCheckinAnswer(e.target.value)}
                              placeholder="Quick 1-line observation (compiled into Play Console feedback summary)..."
                              className="w-full px-3 py-2 rounded-xl text-xs bg-slate-50 dark:bg-purple-950/40 border border-slate-200 dark:border-purple-800/50 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-purple-500/40"
                            />

                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <input
                                  ref={fileInputRef}
                                  type="file"
                                  accept="image/*"
                                  onChange={handleScreenshotPick}
                                  className="hidden"
                                />
                                <button
                                  type="button"
                                  onClick={() => fileInputRef.current?.click()}
                                  disabled={compressingImg}
                                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-100 dark:bg-purple-950/50 hover:bg-slate-200 dark:hover:bg-purple-900/60 border border-slate-200 dark:border-purple-800/60 text-xs font-semibold text-slate-800 dark:text-purple-100"
                                >
                                  <Upload className="w-3.5 h-3.5" />
                                  <span>
                                    {compressingImg
                                      ? 'Compressing...'
                                      : checkinScreenshot
                                      ? 'Replace Screenshot'
                                      : 'Attach App Screenshot'}
                                  </span>
                                </button>
                                {checkinScreenshot && (
                                  <button
                                    type="button"
                                    onClick={() => setLightboxImage(checkinScreenshot)}
                                    className="inline-flex items-center gap-1.5 p-1 pr-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-700 dark:text-emerald-300 font-semibold"
                                  >
                                    <img
                                      src={checkinScreenshot}
                                      alt="Check-in screenshot"
                                      className="w-7 h-7 rounded-lg object-cover"
                                    />
                                    <ZoomIn className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>

                              <button
                                type="button"
                                onClick={() => handleLogDailyCheckin(c)}
                                disabled={checkinBusyId === c.id || compressingImg}
                                className="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-bold transition-colors"
                              >
                                {checkinBusyId === c.id ? 'Logging...' : `Log Day ${nextDay}/${c.durationDays}`}
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* ==================== TAB 3: LAUNCH APP ==================== */}
          {activeTab === 'create' && (
            <form noValidate onSubmit={handleCreateCampaign} className="space-y-4">
              {/* Platform Selector */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setCreatePlatform('android_play');
                    if (createTestersCount < 12) setCreateTestersCount(15);
                  }}
                  className={`p-3 rounded-2xl border text-left transition-all ${
                    createPlatform === 'android_play'
                      ? 'border-emerald-500 bg-emerald-500/10 dark:bg-emerald-950/30'
                      : 'border-slate-200 dark:border-purple-900/40 bg-slate-50 dark:bg-purple-950/20'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-xs text-slate-900 dark:text-white">
                    <Smartphone className="w-4 h-4 text-emerald-500" />
                    <span>Google Play Closed Test</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    12 min testers · 14 continuous days
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setCreatePlatform('ios_testflight')}
                  className={`p-3 rounded-2xl border text-left transition-all ${
                    createPlatform === 'ios_testflight'
                      ? 'border-sky-500 bg-sky-500/10 dark:bg-sky-950/30'
                      : 'border-slate-200 dark:border-purple-900/40 bg-slate-50 dark:bg-purple-950/20'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-xs text-slate-900 dark:text-white">
                    <Apple className="w-4 h-4 text-sky-500" />
                    <span>Apple TestFlight (iOS)</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    iPhone/iPad-only external testers
                  </p>
                </button>
              </div>

              {/* Funding Model Selector */}
              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => setCreateFundingMode('escrow')}
                  className={`p-3 rounded-2xl border text-left transition-all ${
                    createFundingMode === 'escrow'
                      ? 'border-purple-500 bg-purple-500/10 dark:bg-purple-950/35'
                      : 'border-slate-200 dark:border-purple-900/40 bg-slate-50 dark:bg-purple-950/20'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-xs text-slate-900 dark:text-white">
                    <Coins className="w-4 h-4 text-emerald-500" />
                    <span>Paid Escrow Bounty (₦)</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    Locked in escrow · Released on Day {createDurationDays}
                  </p>
                </button>

                <button
                  type="button"
                  onClick={() => setCreateFundingMode('credit_swap')}
                  className={`p-3 rounded-2xl border text-left transition-all ${
                    createFundingMode === 'credit_swap'
                      ? 'border-amber-500 bg-amber-500/10 dark:bg-amber-950/30'
                      : 'border-slate-200 dark:border-purple-900/40 bg-slate-50 dark:bg-purple-950/20'
                  }`}
                >
                  <div className="flex items-center gap-2 font-bold text-xs text-slate-900 dark:text-white">
                    <Zap className="w-4 h-4 text-amber-500" />
                    <span>Karma Credit Swap (Free)</span>
                  </div>
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-1">
                    You have <strong className="font-mono">{myCredits.creditsBalance} Cr</strong> (1 Cr = 1 tester)
                  </p>
                </button>
              </div>

              {/* App Details */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    App Name *
                  </label>
                  <input
                    type="text"
                    value={createAppName}
                    onChange={(e) => setCreateAppName(e.target.value)}
                    placeholder="e.g. NaijaPay Ledger"
                    className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 dark:bg-purple-950/30 border border-slate-200 dark:border-purple-900/50 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Package / Bundle ID (Optional)
                  </label>
                  <input
                    type="text"
                    value={createPackageId}
                    onChange={(e) => setCreatePackageId(e.target.value)}
                    placeholder="e.g. com.naijapay.app"
                    className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 dark:bg-purple-950/30 border border-slate-200 dark:border-purple-900/50 text-slate-900 dark:text-white font-mono"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    {createPlatform === 'android_play'
                      ? 'Play Store Closed Testing Opt-In URL *'
                      : 'Apple TestFlight Public Link *'}
                  </label>
                  <input
                    type="url"
                    value={createOptInUrl}
                    onChange={(e) => setCreateOptInUrl(e.target.value)}
                    placeholder={
                      createPlatform === 'android_play'
                        ? 'https://play.google.com/apps/testing/com.yourapp'
                        : 'https://testflight.apple.com/join/YourCode'
                    }
                    className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 dark:bg-purple-950/30 border border-slate-200 dark:border-purple-900/50 text-slate-900 dark:text-white font-mono"
                  />
                </div>

                {createPlatform === 'android_play' && (
                  <div className="space-y-1 sm:col-span-2">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Google Group Link (Recommended for Closed Testing)
                    </label>
                    <input
                      type="url"
                      value={createGroupUrl}
                      onChange={(e) => setCreateGroupUrl(e.target.value)}
                      placeholder="https://groups.google.com/g/your-app-testers"
                      className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 dark:bg-purple-950/30 border border-slate-200 dark:border-purple-900/50 text-slate-900 dark:text-white font-mono"
                    />
                  </div>
                )}

                <div className="space-y-1 sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Short Description &amp; What to Test *
                  </label>
                  <textarea
                    rows={2}
                    value={createDescription}
                    onChange={(e) => setCreateDescription(e.target.value)}
                    placeholder="Describe your app and what testers should verify during the 14-day closed test..."
                    className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 dark:bg-purple-950/30 border border-slate-200 dark:border-purple-900/50 text-slate-900 dark:text-white"
                  />
                </div>

                <div className="space-y-1 sm:col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                    Key Testing Focus (Optional)
                  </label>
                  <input
                    type="text"
                    value={createFocus}
                    onChange={(e) => setCreateFocus(e.target.value)}
                    placeholder="e.g. Check sign-up OTP, wallet screen, and dark mode contrast"
                    className="w-full px-3.5 py-2.5 rounded-xl text-xs bg-slate-50 dark:bg-purple-950/30 border border-slate-200 dark:border-purple-900/50 text-slate-900 dark:text-white"
                  />
                </div>
              </div>

              {/* Buffer Rule & Duration Controls */}
              <div className="p-4 rounded-2xl bg-slate-50 dark:bg-purple-950/25 border border-slate-200 dark:border-purple-900/40 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-slate-900 dark:text-white">
                      Tester Slots: <span className="font-mono text-purple-600 dark:text-purple-300">{createTestersCount} Testers</span>
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {createPlatform === 'android_play'
                        ? `Google minimum is 12 · +${Math.max(0, createTestersCount - 12)} buffer protects against early uninstalls`
                        : 'Filtered strictly to iPhone & iPad (iOS) device profiles'}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {[12, 15, 18, 20].map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCreateTestersCount(preset)}
                        className={`px-2.5 py-1 rounded-lg text-xs font-mono font-bold ${
                          createTestersCount === preset
                            ? 'bg-purple-600 text-white'
                            : 'bg-white dark:bg-purple-950/60 text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-purple-800/40'
                        }`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                </div>

                <input
                  type="range"
                  min={createPlatform === 'android_play' ? 12 : 5}
                  max={30}
                  value={createTestersCount}
                  onChange={(e) => setCreateTestersCount(Number(e.target.value))}
                  className="w-full accent-purple-600"
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Test Duration (Days)
                    </label>
                    <select
                      value={createDurationDays}
                      onChange={(e) => setCreateDurationDays(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl text-xs bg-white dark:bg-purple-950/50 border border-slate-200 dark:border-purple-800/50 text-slate-900 dark:text-white font-mono"
                    >
                      <option value={7}>7 Days (Quick TestFlight)</option>
                      <option value={14}>14 Days (Google Play Standard)</option>
                      <option value={21}>21 Days (Extended Buffer)</option>
                    </select>
                  </div>

                  {createFundingMode === 'escrow' ? (
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-slate-700 dark:text-slate-200">
                        Bounty per Tester (₦)
                      </label>
                      <div className="flex items-center gap-1.5">
                        {[500, 1000, 1500, 2000].map((amt) => (
                          <button
                            key={amt}
                            type="button"
                            onClick={() => setCreateRewardPerTester(amt)}
                            className={`flex-1 py-2 rounded-xl text-[11px] font-mono font-bold ${
                              createRewardPerTester === amt
                                ? 'bg-emerald-600 text-white'
                                : 'bg-white dark:bg-purple-950/50 text-slate-700 dark:text-slate-300 border border-slate-200 dark:border-purple-800/50'
                            }`}
                          >
                            ₦{amt}
                          </button>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-300 bg-amber-500/10 px-3 py-2 rounded-xl border border-amber-500/20">
                      <Zap className="w-4 h-4 shrink-0" />
                      <span>
                        Costs <strong>{createTestersCount} Test Credits</strong> (Balance: {myCredits.creditsBalance} Cr)
                      </span>
                    </div>
                  )}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-700 dark:text-slate-300 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={createCollectEmails}
                    onChange={(e) => setCreateCollectEmails(e.target.checked)}
                    className="rounded accent-purple-600"
                  />
                  <span>
                    Collect enrolled {createPlatform === 'android_play' ? 'Gmail' : 'Apple ID'} addresses for closed test allowlist
                  </span>
                </label>
              </div>

              {/* Escrow / Credit Summary Footer */}
              <div className="p-4 rounded-2xl bg-purple-900/10 dark:bg-purple-950/40 border border-purple-500/25 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="text-xs font-bold text-slate-900 dark:text-white">
                    {createFundingMode === 'escrow'
                      ? `Total Escrow Lock: ₦${totalEscrowRequired.toLocaleString()}`
                      : `Total Credit Swap: ${createTestersCount} Test Credits`}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {createFundingMode === 'escrow'
                      ? `Funds release to each tester only when they hit Day ${createDurationDays}/${createDurationDays}.`
                      : 'Unused credits refund if you close early.'}
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={creating}
                  className="px-5 py-2.5 rounded-xl bg-purple-600 hover:bg-purple-700 disabled:opacity-50 text-white text-xs font-bold transition-colors whitespace-nowrap"
                >
                  {creating
                    ? 'Launching...'
                    : createFundingMode === 'escrow'
                    ? `Lock ₦${totalEscrowRequired.toLocaleString()} & Launch`
                    : `Spend ${createTestersCount} Credits & Launch`}
                </button>
              </div>
            </form>
          )}

          {/* ==================== TAB 4: MY APPS (DEV CONSOLE & PLAY EXPORT) ==================== */}
          {activeTab === 'my_apps' && (
            <div className="space-y-4">
              {myCreatedCampaigns.length === 0 ? (
                <div className="p-8 rounded-2xl border border-slate-200 dark:border-purple-900/40 bg-slate-50 dark:bg-purple-950/20 text-center space-y-3">
                  <Sparkles className="w-8 h-8 text-purple-500 mx-auto" />
                  <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                    No Apps Listed Yet
                  </h4>
                  <p className="text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                    Launch your Android Closed Test or iOS TestFlight campaign to recruit verified testers, track 14-day retention, and export your Play Console questionnaire.
                  </p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('create')}
                    className="px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold"
                  >
                    Launch First App Campaign
                  </button>
                </div>
              ) : (
                <div className="space-y-3">
                  {myCreatedCampaigns.map((c) => {
                    const isExpanded = expandedDevCampaignId === c.id;
                    const activeList = (c.enrollments || []).filter((e) => e.payoutStatus !== 'forfeited');
                    return (
                      <div
                        key={c.id}
                        className="p-4 rounded-2xl border border-slate-200 dark:border-purple-900/40 bg-white dark:bg-[#170e29] space-y-3"
                      >
                        <div className="flex flex-wrap items-start justify-between gap-2">
                          <div className="space-y-1">
                            <div className="flex items-center gap-2">
                              <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                                {c.appName}
                              </h4>
                              <span
                                className={`px-2 py-0.5 rounded-md text-[10px] font-bold uppercase ${
                                  c.status === 'completed'
                                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                                    : c.status === 'closed'
                                    ? 'bg-slate-200 dark:bg-neutral-800 text-slate-500'
                                    : 'bg-purple-500/15 text-purple-700 dark:text-purple-300'
                                }`}
                              >
                                {c.status.replace('_', ' ')}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                              {c.activeTestersCount} active · {c.completedTestersCount} completed · {c.forfeitedTestersCount} forfeited · Target {c.requiredTesters}
                            </div>
                          </div>

                          <div className="text-right font-mono">
                            {c.fundingMode === 'escrow' ? (
                              <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                ₦{c.remainingEscrow.toLocaleString()} escrow left
                              </div>
                            ) : (
                              <div className="text-xs font-bold text-amber-600 dark:text-amber-300">
                                Credit Swap ({c.creditsSpent} Cr)
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Developer Actions */}
                        <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-100 dark:border-purple-900/30">
                          <button
                            type="button"
                            onClick={() => setExpandedDevCampaignId(isExpanded ? null : c.id)}
                            className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-purple-950/50 text-xs font-semibold text-slate-700 dark:text-purple-200"
                          >
                            {isExpanded ? 'Hide Testers' : `Testers & Proofs (${c.enrollments.length})`}
                          </button>

                          <button
                            type="button"
                            onClick={() => copyTesterEmails(c)}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-purple-950/50 text-xs font-semibold text-slate-700 dark:text-purple-200"
                          >
                            {copiedEmailsId === c.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Mail className="w-3.5 h-3.5" />}
                            <span>{copiedEmailsId === c.id ? 'Copied Emails!' : 'Copy Tester Emails'}</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleExportPlayConsole(c)}
                            disabled={exportBusyId === c.id}
                            className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold"
                          >
                            <FileText className="w-3.5 h-3.5" />
                            <span>{exportBusyId === c.id ? 'Exporting...' : 'Play Console Export'}</span>
                          </button>

                          {c.status !== 'closed' && c.status !== 'completed' && (
                            confirmCloseId === c.id ? (
                              <div className="flex items-center gap-1 ml-auto">
                                <button
                                  type="button"
                                  onClick={() => handleCloseCampaign(c)}
                                  disabled={closingId === c.id}
                                  className="px-2.5 py-1.5 rounded-lg bg-rose-600 text-white text-[11px] font-bold"
                                >
                                  {closingId === c.id ? 'Closing...' : 'Confirm Close & Refund'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmCloseId(null)}
                                  className="px-2 py-1.5 rounded-lg bg-slate-200 dark:bg-purple-950 text-[11px]"
                                >
                                  Cancel
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmCloseId(c.id)}
                                className="ml-auto inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:bg-rose-500/10"
                              >
                                <Undo2 className="w-3.5 h-3.5" />
                                <span>Close &amp; Refund</span>
                              </button>
                            )
                          )}
                        </div>

                        {/* Enrolled Testers & Daily Check-In Proofs */}
                        {isExpanded && (
                          <div className="pt-3 border-t border-slate-200 dark:border-purple-900/40 space-y-2">
                            {c.enrollments.length === 0 ? (
                              <p className="text-xs text-slate-400">
                                No testers have enrolled yet. Share your DevLaunch listing or ensure reward/slots are attractive!
                              </p>
                            ) : (
                              c.enrollments.map((enr) => {
                                const latestShot = [...(enr.checkins || [])]
                                  .reverse()
                                  .find((chk) => Boolean(chk.screenshotUrl))?.screenshotUrl;
                                const canRemoveIdle =
                                  enr.payoutStatus === 'locked' && Number(enr.hoursSinceLastActivity || 0) >= 48;
                                return (
                                  <div
                                    key={enr.id}
                                    className="p-3 rounded-xl bg-slate-50 dark:bg-purple-950/30 border border-slate-200/80 dark:border-purple-900/30 flex flex-wrap items-center justify-between gap-2"
                                  >
                                    <div className="min-w-0 space-y-0.5">
                                      <div className="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-2">
                                        <span>{enr.testerName}</span>
                                        <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-purple-500/15 text-purple-700 dark:text-purple-300">
                                          Day {enr.daysCompleted}/{c.durationDays}
                                        </span>
                                        <span
                                          className={`text-[10px] font-bold ${
                                            enr.payoutStatus === 'released'
                                              ? 'text-emerald-600'
                                              : enr.payoutStatus === 'forfeited'
                                              ? 'text-rose-500'
                                              : 'text-amber-600'
                                          }`}
                                        >
                                          {enr.payoutStatus}
                                        </span>
                                      </div>
                                      <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono">
                                        {enr.testerStoreEmail} · {enr.deviceModel}
                                      </div>
                                      {enr.feedbackSummary && (
                                        <div className="text-[11px] text-slate-700 dark:text-slate-300 italic">
                                          &ldquo;{enr.feedbackSummary}&rdquo;
                                        </div>
                                      )}
                                    </div>

                                    <div className="flex items-center gap-2">
                                      {latestShot && (
                                        <button
                                          type="button"
                                          onClick={() => setLightboxImage(latestShot)}
                                          className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white dark:bg-purple-950 border border-slate-200 dark:border-purple-800 text-[11px] font-semibold"
                                        >
                                          <ZoomIn className="w-3 h-3" />
                                          <span>Proof</span>
                                        </button>
                                      )}
                                      {canRemoveIdle && (
                                        <button
                                          type="button"
                                          onClick={() => handleForfeitSlot(c, enr.id)}
                                          className="px-2.5 py-1 rounded-lg bg-rose-600 text-white text-[11px] font-bold flex items-center gap-1"
                                        >
                                          <Trash2 className="w-3 h-3" />
                                          <span>Replace (&gt;48h Idle)</span>
                                        </button>
                                      )}
                                    </div>
                                  </div>
                                );
                              })
                            )}
                            {activeList.length < 12 && c.platform === 'android_play' && (
                              <div className="flex items-center gap-1.5 text-[11px] text-amber-700 dark:text-amber-300 pt-1">
                                <Info className="w-3.5 h-3.5 shrink-0" />
                                <span>
                                  {12 - activeList.length} more active testers needed to meet Google Play&apos;s 12-tester minimum.
                                </span>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Play Console Questionnaire Export Modal */}
      {exportModalData && (
        <div
          onClick={() => setExportModalData(null)}
          className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-xs flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-xl bg-white dark:bg-[#140b24] rounded-3xl border border-purple-500/30 shadow-2xl overflow-hidden flex flex-col max-h-[85vh]"
          >
            <div className="px-5 py-4 border-b border-slate-200 dark:border-purple-900/40 flex items-center justify-between">
              <div>
                <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                  Google Play Console Production Export
                </h4>
                <p className="text-[11px] text-slate-500 dark:text-slate-400">
                  Copy-paste directly into &ldquo;About your closed test&rdquo;
                </p>
              </div>
              <button
                type="button"
                onClick={() => setExportModalData(null)}
                className="p-1.5 rounded-full hover:bg-slate-100 dark:hover:bg-purple-900/40 text-slate-500"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3">
              <div className="grid grid-cols-3 gap-2 text-center">
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-purple-950/40 border border-slate-200 dark:border-purple-900/30">
                  <div className="text-base font-extrabold text-purple-600 dark:text-purple-300 font-mono">
                    {exportModalData.activeRetained}
                  </div>
                  <div className="text-[10px] text-slate-500">Retained Testers</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-purple-950/40 border border-slate-200 dark:border-purple-900/30">
                  <div className="text-base font-extrabold text-emerald-600 dark:text-emerald-400 font-mono">
                    {exportModalData.completedCount}
                  </div>
                  <div className="text-[10px] text-slate-500">Full 14-Day Runs</div>
                </div>
                <div className="p-2.5 rounded-xl bg-slate-50 dark:bg-purple-950/40 border border-slate-200 dark:border-purple-900/30">
                  <div className="text-base font-extrabold text-amber-600 dark:text-amber-300 font-mono">
                    {exportModalData.totalCheckins}
                  </div>
                  <div className="text-[10px] text-slate-500">Verified Check-Ins</div>
                </div>
              </div>

              <pre className="p-3.5 rounded-2xl bg-slate-900 text-slate-100 text-[11px] font-mono whitespace-pre-wrap leading-relaxed border border-purple-500/20 max-h-72 overflow-y-auto">
                {exportModalData.textReport}
              </pre>
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-purple-900/40 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={downloadExportTxt}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-slate-100 dark:bg-purple-950/60 text-slate-800 dark:text-white text-xs font-bold"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .txt</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(exportModalData.textReport).then(() => {
                    setCopiedReport(true);
                    setTimeout(() => setCopiedReport(false), 2500);
                  });
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-purple-600 hover:bg-purple-700 text-white text-xs font-bold"
              >
                {copiedReport ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedReport ? 'Copied!' : 'Copy All for Play Console'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Screenshot Lightbox */}
      {lightboxImage && (
        <div
          onClick={() => setLightboxImage(null)}
          className="fixed inset-0 z-[70] bg-black/90 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxImage(null)}
            className="absolute top-4 right-4 p-2 rounded-full bg-white/10 text-white hover:bg-white/20"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={lightboxImage}
            alt="Test check-in proof"
            onClick={(e) => e.stopPropagation()}
            className="max-w-full max-h-[85vh] rounded-2xl shadow-2xl object-contain"
          />
        </div>
      )}
    </div>
  );
};
