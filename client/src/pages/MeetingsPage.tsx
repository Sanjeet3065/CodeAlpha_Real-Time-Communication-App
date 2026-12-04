import React, { useState, useEffect, useCallback, useRef } from 'react';
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { DashboardLayout } from '@/components/dashboard/DashboardLayout';
import { Card } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import { ModalShell } from '@/components/ui/ModalShell';
import { cn } from '@/lib/utils';
import {
  getMeetingStatusMeta,
  MEETING_STATUS_META,
  STUDIO_INPUT_CLASS,
  STUDIO_ALERT_DANGER_CLASS,
} from '@/lib/studioTokens';
import {
  Calendar,
  Clock,
  Plus,
  Search,
  Users,
  Share2,
  Eye,
  RefreshCw,
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  X,
  History,
  Trash2,
  Check,
  Loader2,
  Video,
  KeyRound,
} from 'lucide-react';
import { schedulingApi } from '@/services/schedulingApi';
import { ScheduleMeetingModal } from '@/components/dashboard/ScheduleMeetingModal';
import { RescheduleModal } from '@/components/dashboard/RescheduleModal';
import { CancelMeetingModal } from '@/components/dashboard/CancelMeetingModal';
import { MeetingInvitationModal } from '@/components/dashboard/MeetingInvitationModal';
import { InstantMeetingModal } from '@/components/dashboard/InstantMeetingModal';
import { JoinMeetingModal } from '@/components/dashboard/JoinMeetingModal';
import type {
  IScheduledMeeting,
  IMeetingHistoryItem,
  IMeetingHistoryDetails,
} from '@/types/scheduling';

type HistoryStatusFilter = 'ALL' | 'SCHEDULED' | 'ACTIVE' | 'ENDED' | 'CANCELLED' | 'EXPIRED';
type HistoryRoleFilter = 'ALL' | 'host' | 'participant';

const HISTORY_STATUS_OPTIONS: ReadonlyArray<{ value: HistoryStatusFilter; label: string }> = [
  { value: 'ALL', label: 'All Statuses' },
  { value: 'SCHEDULED', label: MEETING_STATUS_META.SCHEDULED.label },
  { value: 'ACTIVE', label: MEETING_STATUS_META.ACTIVE.label },
  { value: 'ENDED', label: MEETING_STATUS_META.ENDED.label },
  { value: 'CANCELLED', label: MEETING_STATUS_META.CANCELLED.label },
  { value: 'EXPIRED', label: MEETING_STATUS_META.EXPIRED.label },
];

export const MeetingsPage: React.FC = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams] = useSearchParams();
  const cancelDeleteBtnRef = useRef<HTMLButtonElement>(null);

  const resolveTabFromUrl = useCallback((): 'scheduled' | 'history' => {
    if (
      location.pathname === '/meetings/history' ||
      searchParams.get('tab')?.toLowerCase() === 'history'
    ) {
      return 'history';
    }
    return 'scheduled';
  }, [location.pathname, searchParams]);

  const [activeTab, setActiveTab] = useState<'scheduled' | 'history'>(() => resolveTabFromUrl());

  useEffect(() => {
    setActiveTab(resolveTabFromUrl());
  }, [resolveTabFromUrl]);

  const switchTab = (nextTab: 'scheduled' | 'history') => {
    setActiveTab(nextTab);
    setSelectedHistoryIds([]);
    setDeleteConfirmTargets(null);
    setHistoryFeedback(null);
    const targetPath = nextTab === 'history' ? '/meetings/history' : '/meetings';
    if (location.pathname !== targetPath || searchParams.has('tab')) {
      navigate(targetPath, { replace: false });
    }
  };

  // Upcoming meetings state
  const [upcomingMeetings, setUpcomingMeetings] = useState<IScheduledMeeting[]>([]);
  const [upcomingPage, setUpcomingPage] = useState(1);
  const [upcomingTotalPages, setUpcomingTotalPages] = useState(1);
  const [isUpcomingLoading, setIsUpcomingLoading] = useState(false);
  const [upcomingError, setUpcomingError] = useState<string | null>(null);

  // History state
  const [historyMeetings, setHistoryMeetings] = useState<IMeetingHistoryItem[]>([]);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyTotalPages, setHistoryTotalPages] = useState(1);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [isHistoryLoading, setIsHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyFeedback, setHistoryFeedback] = useState<string | null>(null);
  const [selectedHistoryIds, setSelectedHistoryIds] = useState<string[]>([]);
  const [deleteConfirmTargets, setDeleteConfirmTargets] = useState<IMeetingHistoryItem[] | null>(null);
  const [isDeletingHistory, setIsDeletingHistory] = useState(false);
  const [deleteHistoryError, setDeleteHistoryError] = useState<string | null>(null);

  // History filter state
  const [historyStatusFilter, setHistoryStatusFilter] = useState<HistoryStatusFilter>('ALL');
  const [historyRoleFilter, setHistoryRoleFilter] = useState<HistoryRoleFilter>('ALL');
  const [historySearchTerm, setHistorySearchTerm] = useState('');
  const [debouncedHistorySearchTerm, setDebouncedHistorySearchTerm] = useState('');
  const [historySortOrder, setHistorySortOrder] = useState<'desc' | 'asc'>('desc');
  const historyRequestSeqRef = useRef(0);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedHistorySearchTerm(historySearchTerm);
    }, 250);
    return () => clearTimeout(timer);
  }, [historySearchTerm]);

  // Modals state
  const [isScheduleModalOpen, setIsScheduleModalOpen] = useState(false);
  const [isInstantModalOpen, setIsInstantModalOpen] = useState(false);
  const [isJoinModalOpen, setIsJoinModalOpen] = useState(false);
  const [rescheduleMeeting, setRescheduleMeeting] = useState<IScheduledMeeting | null>(null);
  const [cancelMeeting, setCancelMeeting] = useState<IScheduledMeeting | null>(null);
  const [invitationCode, setInvitationCode] = useState<string | null>(null);

  // History Details Modal state
  const [selectedHistoryDetails, setSelectedHistoryDetails] = useState<IMeetingHistoryDetails | null>(null);

  // Fetch upcoming scheduled meetings
  const fetchUpcoming = useCallback(async (page = 1) => {
    try {
      setIsUpcomingLoading(true);
      setUpcomingError(null);
      const res = await schedulingApi.listUpcomingMeetings({ page, limit: 10 });
      setUpcomingMeetings(res.meetings);
      setUpcomingPage(res.pagination.page);
      setUpcomingTotalPages(res.pagination.totalPages);
    } catch (err: unknown) {
      setUpcomingError(err instanceof Error ? err.message : 'Failed to load upcoming sessions.');
    } finally {
      setIsUpcomingLoading(false);
    }
  }, []);

  // Fetch past meeting history
  const fetchHistory = useCallback(async (page = 1) => {
    const requestSeq = ++historyRequestSeqRef.current;
    try {
      setIsHistoryLoading(true);
      setHistoryError(null);

      const apiStatus: 'all' | 'ENDED' | 'CANCELLED' | 'ACTIVE' | 'EXPIRED' | 'SCHEDULED' =
        historyStatusFilter === 'ALL' ? 'all' : historyStatusFilter;
      const apiRole: 'all' | 'host' | 'participant' =
        historyRoleFilter === 'ALL' ? 'all' : historyRoleFilter;

      const res = await schedulingApi.listMeetingHistory({
        page,
        limit: 10,
        status: apiStatus,
        role: apiRole,
        search: debouncedHistorySearchTerm.trim() || undefined,
        sort: historySortOrder,
      });

      if (requestSeq !== historyRequestSeqRef.current) {
        return;
      }

      setHistoryMeetings(res.meetings);
      setHistoryPage(res.pagination.page);
      setHistoryTotalPages(res.pagination.totalPages);
      setHistoryTotal(res.pagination.total);
      setSelectedHistoryIds((prev) =>
        prev.filter((id) => res.meetings.some((m) => m.id === id))
      );
    } catch (err: unknown) {
      if (requestSeq !== historyRequestSeqRef.current) {
        return;
      }
      setHistoryError(err instanceof Error ? err.message : 'Failed to load meeting history.');
    } finally {
      if (requestSeq === historyRequestSeqRef.current) {
        setIsHistoryLoading(false);
      }
    }
  }, [historyStatusFilter, historyRoleFilter, debouncedHistorySearchTerm, historySortOrder]);

  useEffect(() => {
    if (activeTab === 'scheduled') {
      void fetchUpcoming(1);
    } else {
      void fetchHistory(1);
    }
  }, [activeTab, fetchUpcoming, fetchHistory]);

  const handleOpenHistoryDetails = async (meetingId: string) => {
    try {
      setHistoryError(null);
      const details = await schedulingApi.getMeetingHistoryDetails(meetingId);
      setSelectedHistoryDetails(details);
    } catch (err: unknown) {
      setHistoryError(
        err instanceof Error ? err.message : 'Unable to load meeting history details.'
      );
    }
  };

  const toggleHistorySelection = (meetingId: string) => {
    setSelectedHistoryIds((prev) =>
      prev.includes(meetingId) ? prev.filter((id) => id !== meetingId) : [...prev, meetingId]
    );
  };

  const allVisibleSelected =
    historyMeetings.length > 0 &&
    historyMeetings.every((item) => selectedHistoryIds.includes(item.id));

  const toggleSelectAllVisible = () => {
    if (allVisibleSelected) {
      setSelectedHistoryIds([]);
    } else {
      setSelectedHistoryIds(historyMeetings.map((item) => item.id));
    }
  };

  const requestSingleDelete = (item: IMeetingHistoryItem) => {
    setDeleteHistoryError(null);
    setDeleteConfirmTargets([item]);
  };

  const requestBulkDelete = () => {
    const selectedItems = historyMeetings.filter((m) => selectedHistoryIds.includes(m.id));
    if (selectedItems.length === 0) return;
    setDeleteHistoryError(null);
    setDeleteConfirmTargets(selectedItems);
  };

  const handleConfirmDeleteHistory = async () => {
    if (!deleteConfirmTargets || deleteConfirmTargets.length === 0) return;
    try {
      setIsDeletingHistory(true);
      setDeleteHistoryError(null);
      const targetIds = deleteConfirmTargets.map((item) => item.id);

      if (targetIds.length === 1) {
        await schedulingApi.deleteMeetingHistoryEntry(targetIds[0]);
      } else {
        await schedulingApi.deleteMeetingHistoryEntries(targetIds);
      }

      const deletedSet = new Set(targetIds);
      const remainingCountOnPage = historyMeetings.filter((m) => !deletedSet.has(m.id)).length;
      const nextPage = remainingCountOnPage === 0 && historyPage > 1 ? historyPage - 1 : historyPage;

      setSelectedHistoryIds((prev) => prev.filter((id) => !deletedSet.has(id)));
      setDeleteConfirmTargets(null);
      setHistoryFeedback(
        targetIds.length === 1
          ? `"${deleteConfirmTargets[0].title}" removed from your meeting history.`
          : `${targetIds.length} records removed from your meeting history.`
      );
      window.dispatchEvent(new CustomEvent('connectly:history-updated'));
      await fetchHistory(nextPage);
    } catch (err: unknown) {
      setDeleteHistoryError(
        err instanceof Error ? err.message : 'Unable to remove selected meeting history.'
      );
    } finally {
      setIsDeletingHistory(false);
    }
  };

  const resetHistoryFilters = () => {
    setHistorySearchTerm('');
    setHistoryStatusFilter('ALL');
    setHistoryRoleFilter('ALL');
  };

  return (
    <DashboardLayout title="Meetings">
      {/* Top Toolbar: Tabs + Quick Actions */}
      <Card className="p-3 sm:p-4 bg-[#FAF9F6] dark:bg-[#1C1F24] border-[#DDDAD0] dark:border-[#2B3038] shadow-cly-sm rounded-2xl mb-5 sm:mb-6">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          {/* Segmented Tab Switcher */}
          <div className="w-full sm:w-auto grid grid-cols-2 sm:inline-flex items-center p-1 bg-[#F3F2EE] dark:bg-[#141619] border border-[#DDDAD0] dark:border-[#2B3038] rounded-xl sm:self-start">
            <button
              type="button"
              onClick={() => switchTab('scheduled')}
              className={cn(
                'inline-flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors',
                activeTab === 'scheduled'
                  ? 'bg-[#FAF9F6] dark:bg-[#1F302E] text-[#2F6F68] dark:text-[#5FA399] shadow-cly-sm'
                  : 'text-[#555D66] dark:text-[#A3AAB2] hover:text-[#1F2428] dark:hover:text-[#EAECEE]'
              )}
            >
              <span>Upcoming</span>
              {upcomingMeetings.length > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-[#E2ECE9] dark:bg-[#2A3F3C] text-[#2F6F68] dark:text-[#7BC4B9]">
                  {upcomingMeetings.length}
                </span>
              )}
            </button>
            <button
              type="button"
              onClick={() => switchTab('history')}
              className={cn(
                'inline-flex items-center justify-center gap-2 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors',
                activeTab === 'history'
                  ? 'bg-[#FAF9F6] dark:bg-[#1F302E] text-[#2F6F68] dark:text-[#5FA399] shadow-cly-sm'
                  : 'text-[#555D66] dark:text-[#A3AAB2] hover:text-[#1F2428] dark:hover:text-[#EAECEE]'
              )}
            >
              <span>Past History</span>
              {historyTotal > 0 && (
                <span className="px-1.5 py-0.5 rounded-full text-[10px] bg-[#EAE8E1] dark:bg-[#24282E] text-[#555D66] dark:text-[#A3AAB2]">
                  {historyTotal}
                </span>
              )}
            </button>
          </div>

          {/* Quick Actions */}
          <div className="grid grid-cols-2 mobile-sm:grid-cols-3 sm:flex sm:flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsJoinModalOpen(true)}
              className="justify-center"
              leftIcon={<KeyRound className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Join
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setIsInstantModalOpen(true)}
              className="justify-center"
              leftIcon={<Video className="w-3.5 h-3.5" aria-hidden="true" />}
            >
              Instant
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setIsScheduleModalOpen(true)}
              className="col-span-2 mobile-sm:col-span-1 justify-center"
              leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
            >
              Schedule
            </Button>
          </div>
        </div>
      </Card>

      {/* ========================================================================= */}
      {/* TAB 1: UPCOMING & SCHEDULED MEETINGS                                      */}
      {/* ========================================================================= */}
      {activeTab === 'scheduled' && (
        <div className="space-y-4">
          {isUpcomingLoading && upcomingMeetings.length === 0 ? (
            <Card className="p-12 text-center flex flex-col items-center justify-center">
              <RefreshCw className="w-8 h-8 text-[#2F6F68] dark:text-[#5FA399] animate-spin mb-3" aria-hidden="true" />
              <p className="text-xs text-[#555D66] dark:text-[#A3AAB2]">Loading scheduled sessions...</p>
            </Card>
          ) : upcomingError ? (
            <Card className={cn('p-8 text-center', STUDIO_ALERT_DANGER_CLASS)}>
              <AlertCircle className="w-8 h-8 text-[#C24D4D] dark:text-[#D46A6A] mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-bold text-[#9E3939] dark:text-[#E58484] mb-1">
                Failed to Load Schedule
              </p>
              <p className="text-xs text-[#9E3939]/90 dark:text-[#E58484]/90 mb-4">{upcomingError}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void fetchUpcoming(1)}>
                Retry
              </Button>
            </Card>
          ) : upcomingMeetings.length === 0 ? (
            <Card className="p-6 sm:p-12 bg-[#FAF9F6] dark:bg-[#1C1F24] border-[#DDDAD0] dark:border-[#2B3038] shadow-cly-sm rounded-2xl text-center flex flex-col items-center justify-center min-h-[340px] sm:min-h-[380px]">
              <div className="w-16 h-16 rounded-2xl bg-[#E2ECE9] dark:bg-[#1F302E] text-[#2F6F68] dark:text-[#5FA399] flex items-center justify-center mb-4">
                <Calendar className="w-8 h-8" aria-hidden="true" />
              </div>
              <h3 className="font-display text-base sm:text-lg font-bold text-[#1F2428] dark:text-[#EAECEE] mb-1">
                No upcoming meetings
              </h3>
              <p className="text-xs sm:text-sm text-[#555D66] dark:text-[#A3AAB2] max-w-md mx-auto mb-6 leading-relaxed">
                Schedule a room or start an instant session.
              </p>
              <div className="flex items-center justify-center gap-2.5 flex-wrap">
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => setIsScheduleModalOpen(true)}
                  leftIcon={<Plus className="w-4 h-4" aria-hidden="true" />}
                >
                  Schedule Meeting
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setIsInstantModalOpen(true)}
                  leftIcon={<Video className="w-3.5 h-3.5" aria-hidden="true" />}
                >
                  Instant Meeting
                </Button>
              </div>
            </Card>
          ) : (
            <div className="space-y-3">
              {upcomingMeetings.map((m) => {
                const startDate = m.scheduledStartAt ? new Date(m.scheduledStartAt) : null;
                const formattedDate = startDate
                  ? startDate.toLocaleDateString([], {
                      weekday: 'short',
                      month: 'short',
                      day: 'numeric',
                      year: 'numeric',
                    })
                  : 'Date not set';
                const formattedTime = startDate
                  ? startDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
                  : '';
                const upcomingStatusMeta = getMeetingStatusMeta(m.status);

                return (
                  <Card
                    key={m.id}
                    className="p-4 sm:p-5 bg-[#FAF9F6] dark:bg-[#1C1F24] border-[#DDDAD0] dark:border-[#2B3038] border-l-2 border-l-[#2F6F68] dark:border-l-[#5FA399] shadow-cly-sm rounded-2xl hover:border-[#2F6F68]/40 dark:hover:border-[#5FA399]/40 transition-all"
                  >
                    <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
                      {/* Left Info */}
                      <div className="space-y-1.5 flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-[#2F6F68] dark:text-[#5FA399] flex items-center gap-1.5">
                            <Clock className="w-3.5 h-3.5" aria-hidden="true" />
                            {formattedDate} at {formattedTime}
                          </span>
                          <span className="text-[10px] text-[#636B74] dark:text-[#A3AAB2]">
                            ({m.scheduledTimeZone})
                          </span>
                          <span
                            className={cn(
                              'inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-medium border select-none',
                              upcomingStatusMeta.badgeClass
                            )}
                          >
                            {upcomingStatusMeta.label}
                          </span>
                          <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F3F2EE] dark:bg-[#141619] border border-[#DDDAD0] dark:border-[#2B3038] font-medium text-[#1F2428] dark:text-[#EAECEE]">
                            {m.durationMinutes} mins
                          </span>
                          {m.settings?.waitingRoomEnabled && (
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#E2ECE9] dark:bg-[#1F302E] text-[#2F6F68] dark:text-[#5FA399] font-semibold">
                              Waiting Room Active
                            </span>
                          )}
                        </div>

                        <h3 className="font-display text-base font-bold text-[#1F2428] dark:text-[#EAECEE] truncate">
                          {m.title}
                        </h3>

                        {m.description && (
                          <p className="text-xs text-[#555D66] dark:text-[#A3AAB2] line-clamp-1 max-w-2xl">
                            {m.description}
                          </p>
                        )}

                        <div className="flex items-center gap-4 text-xs text-[#555D66] dark:text-[#A3AAB2] pt-1 flex-wrap">
                          <span className="font-mono text-[#2F6F68] dark:text-[#5FA399] font-semibold">
                            {m.meetingCode}
                          </span>
                          <span>
                            Host: <strong className="text-[#1F2428] dark:text-[#EAECEE]">{m.hostName}</strong>
                          </span>
                          <span className="flex items-center gap-1">
                            <Users className="w-3.5 h-3.5" aria-hidden="true" />
                            {m.invitees?.length || 0} Invited
                          </span>
                        </div>
                      </div>

                      {/* Right Actions */}
                      <div className="flex items-center gap-2 flex-wrap shrink-0 pt-2 md:pt-0 border-t md:border-t-0 border-[#DDDAD0] dark:border-[#2B3038]">
                        <Button
                          type="button"
                          variant="primary"
                          size="sm"
                          onClick={() => navigate(`/lobby/${m.meetingCode}`)}
                        >
                          Join Room
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setInvitationCode(m.meetingCode)}
                          title="View & Copy Invitation"
                          leftIcon={<Share2 className="w-3.5 h-3.5" aria-hidden="true" />}
                        >
                          Invite
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setRescheduleMeeting(m)}
                        >
                          Reschedule
                        </Button>

                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => setCancelMeeting(m)}
                          className="text-[#C24D4D] dark:text-[#D46A6A] hover:bg-[#F6E6E6] dark:hover:bg-[#332022] hover:text-[#9E3939] dark:hover:text-[#E58484] hover:border-[#C24D4D]/40 dark:hover:border-[#D46A6A]/40"
                        >
                          Cancel
                        </Button>
                      </div>
                    </div>
                  </Card>
                );
              })}

              {/* Pagination */}
              {upcomingTotalPages > 1 && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 pt-4 px-2">
                  <span className="text-xs text-[#555D66] dark:text-[#A3AAB2]">
                    Page {upcomingPage} of {upcomingTotalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={upcomingPage <= 1}
                      onClick={() => void fetchUpcoming(upcomingPage - 1)}
                      leftIcon={<ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={upcomingPage >= upcomingTotalPages}
                      onClick={() => void fetchUpcoming(upcomingPage + 1)}
                      rightIcon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* ========================================================================= */}
      {/* TAB 2: MEETING HISTORY                                                    */}
      {/* ========================================================================= */}
      {activeTab === 'history' && (
        <div className="space-y-4">
          {historyFeedback && (
            <div
              role="status"
              className="flex items-center justify-between gap-3 px-4 py-2.5 rounded-xl bg-[#E2ECE9] dark:bg-[#1F302E] border border-[#2F6F68]/25 dark:border-[#5FA399]/30 text-xs font-medium text-[#255A54] dark:text-[#7BC4B9] cly-animate-fade"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Check className="w-4 h-4 shrink-0 text-[#2F6F68] dark:text-[#5FA399]" aria-hidden="true" />
                <span className="truncate">{historyFeedback}</span>
              </div>
              <button
                type="button"
                onClick={() => setHistoryFeedback(null)}
                aria-label="Dismiss notification"
                className="p-1 rounded-lg hover:bg-black/5 dark:hover:bg-white/10 transition-colors shrink-0"
              >
                <X className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* History Filters Toolbar */}
          <Card className="p-3.5 sm:p-4 bg-[#FAF9F6] dark:bg-[#1C1F24] border-[#DDDAD0] dark:border-[#2B3038] shadow-cly-sm rounded-2xl">
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-2.5 sm:gap-3 items-center">
              {/* Search Bar */}
              <div className="col-span-1 relative">
                <Search
                  className="w-4 h-4 text-[#636B74] dark:text-[#A3AAB2] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={historySearchTerm}
                  onChange={(e) => setHistorySearchTerm(e.target.value)}
                  placeholder="Search title or cly-xxx-xxx..."
                  aria-label="Search meetings"
                  className={cn(STUDIO_INPUT_CLASS, 'pl-9 text-xs sm:text-sm')}
                />
              </div>

              {/* Status Filter */}
              <div className="col-span-1">
                <select
                  value={historyStatusFilter}
                  onChange={(e) => setHistoryStatusFilter(e.target.value as HistoryStatusFilter)}
                  aria-label="Filter by status"
                  className={cn(
                    STUDIO_INPUT_CLASS,
                    'text-xs sm:text-sm [color-scheme:light] dark:[color-scheme:dark]'
                  )}
                >
                  {HISTORY_STATUS_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              {/* Role Filter */}
              <div className="col-span-1">
                <select
                  value={historyRoleFilter}
                  onChange={(e) => setHistoryRoleFilter(e.target.value as HistoryRoleFilter)}
                  aria-label="Filter by role"
                  className={cn(
                    STUDIO_INPUT_CLASS,
                    'text-xs sm:text-sm [color-scheme:light] dark:[color-scheme:dark]'
                  )}
                >
                  <option value="ALL">All Roles</option>
                  <option value="host">Hosted by Me</option>
                  <option value="participant">Attended as Participant</option>
                </select>
              </div>

              {/* Sort Order */}
              <div className="col-span-1">
                <select
                  value={historySortOrder}
                  onChange={(e) => setHistorySortOrder(e.target.value as 'desc' | 'asc')}
                  aria-label="Sort meetings"
                  className={cn(
                    STUDIO_INPUT_CLASS,
                    'text-xs sm:text-sm [color-scheme:light] dark:[color-scheme:dark]'
                  )}
                >
                  <option value="desc">Newest First</option>
                  <option value="asc">Oldest First</option>
                </select>
              </div>
            </div>
          </Card>

          {/* History List */}
          {isHistoryLoading && historyMeetings.length === 0 ? (
            <Card className="p-12 text-center flex flex-col items-center justify-center">
              <RefreshCw className="w-8 h-8 text-[#2F6F68] dark:text-[#5FA399] animate-spin mb-3" aria-hidden="true" />
              <p className="text-xs text-[#555D66] dark:text-[#A3AAB2]">Loading meeting history records...</p>
            </Card>
          ) : historyError ? (
            <Card className={cn('p-8 text-center', STUDIO_ALERT_DANGER_CLASS)}>
              <AlertCircle className="w-8 h-8 text-[#C24D4D] dark:text-[#D46A6A] mx-auto mb-2" aria-hidden="true" />
              <p className="text-sm font-bold text-[#9E3939] dark:text-[#E58484] mb-1">
                Failed to Load History
              </p>
              <p className="text-xs text-[#9E3939]/90 dark:text-[#E58484]/90 mb-4">{historyError}</p>
              <Button type="button" variant="outline" size="sm" onClick={() => void fetchHistory(1)}>
                Retry
              </Button>
            </Card>
          ) : historyMeetings.length === 0 ? (
            <Card className="p-6 sm:p-12 bg-[#FAF9F6] dark:bg-[#1C1F24] border-[#DDDAD0] dark:border-[#2B3038] shadow-cly-sm rounded-2xl text-center flex flex-col items-center justify-center min-h-[340px] sm:min-h-[380px]">
              <div className="w-16 h-16 rounded-2xl bg-[#F3F2EE] dark:bg-[#141619] text-[#636B74] dark:text-[#A3AAB2] flex items-center justify-center mb-4">
                <History className="w-8 h-8" aria-hidden="true" />
              </div>
              <h3 className="font-display text-base sm:text-lg font-bold text-[#1F2428] dark:text-[#EAECEE] mb-1">
                No past meetings
              </h3>
              <p className="text-xs sm:text-sm text-[#555D66] dark:text-[#A3AAB2] max-w-md mx-auto mb-6 leading-relaxed">
                {historySearchTerm || historyStatusFilter !== 'ALL' || historyRoleFilter !== 'ALL'
                  ? 'No sessions match your current filters.'
                  : 'Ended or cancelled sessions appear here.'}
              </p>
              {(historySearchTerm || historyStatusFilter !== 'ALL' || historyRoleFilter !== 'ALL') && (
                <Button type="button" variant="outline" size="sm" onClick={resetHistoryFilters}>
                  Clear Filters
                </Button>
              )}
            </Card>
          ) : (
            <div className="space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-1.5 text-xs text-[#555D66] dark:text-[#A3AAB2] px-1">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={allVisibleSelected}
                    aria-label="Select all visible meetings"
                    onClick={toggleSelectAllVisible}
                    className={cn(
                      'w-[18px] h-[18px] rounded-md border flex items-center justify-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6F68] dark:focus-visible:ring-[#5FA399]',
                      allVisibleSelected
                        ? 'bg-[#2F6F68] dark:bg-[#5FA399] border-[#2F6F68] dark:border-[#5FA399] text-white dark:text-[#141619]'
                        : 'bg-[#FAF9F6] dark:bg-[#1C1F24] border-[#CCC8BC] dark:border-[#3A404A] hover:border-[#2F6F68] dark:hover:border-[#5FA399]'
                    )}
                  >
                    {allVisibleSelected && <Check className="w-3 h-3 stroke-[2.75]" aria-hidden="true" />}
                  </button>
                  <button
                    type="button"
                    onClick={toggleSelectAllVisible}
                    className="font-medium text-[#555D66] dark:text-[#A3AAB2] hover:text-[#1F2428] dark:hover:text-[#EAECEE] transition-colors"
                  >
                    {allVisibleSelected ? 'Deselect all' : 'Select all'}
                  </button>
                  <span aria-hidden="true" className="text-[#DDDAD0] dark:text-[#2B3038]">|</span>
                  <span>
                    Showing {historyMeetings.length} of {historyTotal} records
                  </span>
                </div>
                <span className="text-[11px] text-[#636B74] dark:text-[#8E96A0]">
                  Removals apply only to your account
                </span>
              </div>

              {selectedHistoryIds.length > 0 && (
                <div
                  role="region"
                  aria-label="Selected history actions"
                  className="px-4 py-2.5 rounded-xl bg-[#FAF9F6] dark:bg-[#1C1F24] border border-[#C24D4D]/30 dark:border-[#D46A6A]/35 shadow-cly-sm flex flex-wrap items-center justify-between gap-3 cly-animate-fade"
                >
                  <div className="flex items-center gap-2.5 text-xs">
                    <span className="px-2.5 py-0.5 rounded-full bg-[#E2ECE9] dark:bg-[#1F302E] text-[#2F6F68] dark:text-[#5FA399] font-semibold">
                      {selectedHistoryIds.length} selected
                    </span>
                    <button
                      type="button"
                      onClick={() => setSelectedHistoryIds([])}
                      className="text-[#555D66] dark:text-[#A3AAB2] hover:text-[#1F2428] dark:hover:text-[#EAECEE] font-medium transition-colors"
                    >
                      Clear
                    </button>
                  </div>
                  <Button
                    type="button"
                    variant="destructive"
                    size="sm"
                    onClick={requestBulkDelete}
                    leftIcon={<Trash2 className="w-3.5 h-3.5" aria-hidden="true" />}
                  >
                    Delete Selected
                  </Button>
                </div>
              )}

              {historyMeetings.map((item) => {
                const isSelected = selectedHistoryIds.includes(item.id);
                const statusMeta = getMeetingStatusMeta(item.status);
                return (
                  <Card
                    key={item.id}
                    className={cn(
                      'p-4 bg-[#FAF9F6] dark:bg-[#1C1F24] shadow-cly-sm rounded-2xl transition-all',
                      isSelected
                        ? 'border-[#2F6F68] dark:border-[#5FA399] ring-1 ring-[#2F6F68]/20 dark:ring-[#5FA399]/25'
                        : 'border-[#DDDAD0] dark:border-[#2B3038] hover:border-[#2F6F68]/30 dark:hover:border-[#5FA399]/30'
                    )}
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <button
                          type="button"
                          role="checkbox"
                          aria-checked={isSelected}
                          aria-label={`Select ${item.title}`}
                          onClick={() => toggleHistorySelection(item.id)}
                          className={cn(
                            'mt-1 w-[18px] h-[18px] rounded-md border flex items-center justify-center shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6F68] dark:focus-visible:ring-[#5FA399]',
                            isSelected
                              ? 'bg-[#2F6F68] dark:bg-[#5FA399] border-[#2F6F68] dark:border-[#5FA399] text-white dark:text-[#141619]'
                              : 'bg-[#F3F2EE] dark:bg-[#141619] border-[#CCC8BC] dark:border-[#3A404A] hover:border-[#2F6F68] dark:hover:border-[#5FA399]'
                          )}
                        >
                          {isSelected && <Check className="w-3 h-3 stroke-[2.75]" aria-hidden="true" />}
                        </button>

                        <div className="space-y-1 min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-bold text-[#2F6F68] dark:text-[#5FA399]">
                              {item.meetingCode}
                            </span>
                            <span
                              className={cn(
                                'inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium border select-none',
                                statusMeta.badgeClass
                              )}
                            >
                              {statusMeta.label}
                            </span>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#F3F2EE] dark:bg-[#141619] border border-[#DDDAD0] dark:border-[#2B3038] text-[#1F2428] dark:text-[#EAECEE] font-semibold capitalize">
                              Role: {item.userRole}
                            </span>
                          </div>

                          <h4 className="font-display text-sm font-bold text-[#1F2428] dark:text-[#EAECEE] truncate">
                            {item.title}
                          </h4>

                          <div className="flex items-center gap-4 text-xs text-[#555D66] dark:text-[#A3AAB2] flex-wrap">
                            <span>
                              {new Date(item.createdAt).toLocaleDateString([], {
                                month: 'short',
                                day: 'numeric',
                                year: 'numeric',
                              })}
                            </span>
                            <span>Host: {item.hostName}</span>
                            <span>
                              Duration: <strong className="text-[#1F2428] dark:text-[#EAECEE]">{item.formattedDuration}</strong>
                            </span>
                            {item.cancelledAt && (
                              <span className="text-[#C24D4D] dark:text-[#D46A6A] font-medium">
                                Cancelled {item.cancellationReason ? `(${item.cancellationReason})` : ''}
                              </span>
                            )}
                          </div>
                        </div>
                      </div>

                      <div className="w-full sm:w-auto shrink-0 flex items-center justify-between sm:justify-end gap-2 pt-2.5 sm:pt-0 border-t sm:border-t-0 border-[#DDDAD0]/70 dark:border-[#2B3038]">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => void handleOpenHistoryDetails(item.id)}
                          leftIcon={<Eye className="w-3.5 h-3.5" aria-hidden="true" />}
                          className="flex-1 sm:flex-initial justify-center"
                        >
                          View Details
                        </Button>
                        <button
                          type="button"
                          onClick={() => requestSingleDelete(item)}
                          aria-label={`Delete ${item.title} from history`}
                          title="Remove from your history"
                          className="min-w-[36px] min-h-[36px] p-2 rounded-lg border border-[#DDDAD0] dark:border-[#2B3038] bg-[#FAF9F6] dark:bg-[#1C1F24] text-[#636B74] dark:text-[#A3AAB2] hover:text-[#C24D4D] dark:hover:text-[#D46A6A] hover:border-[#C24D4D]/40 dark:hover:border-[#D46A6A]/40 hover:bg-[#F6E6E6] dark:hover:bg-[#332022] transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#C24D4D] dark:focus-visible:ring-[#D46A6A]"
                        >
                          <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      </div>
                    </div>
                  </Card>
                );
              })}

              {/* History Pagination */}
              {historyTotalPages > 1 && (
                <div className="flex flex-col sm:flex-row items-center justify-between gap-2.5 pt-4 px-2">
                  <span className="text-xs text-[#555D66] dark:text-[#A3AAB2]">
                    Page {historyPage} of {historyTotalPages}
                  </span>
                  <div className="flex gap-2">
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={historyPage <= 1}
                      onClick={() => void fetchHistory(historyPage - 1)}
                      leftIcon={<ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />}
                    >
                      Previous
                    </Button>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={historyPage >= historyTotalPages}
                      onClick={() => void fetchHistory(historyPage + 1)}
                      rightIcon={<ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />}
                    >
                      Next
                    </Button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* History Details Modal */}
      <ModalShell
        isOpen={Boolean(selectedHistoryDetails)}
        onClose={() => setSelectedHistoryDetails(null)}
        title="Meeting Session Record"
        titleId="history-details-title"
        subtitle={selectedHistoryDetails?.meeting.meetingCode}
        icon={<History className="w-4 h-4" aria-hidden="true" />}
        size="lg"
        className="max-w-xl"
        closeLabel="Close session record"
        footer={
          <div className="flex justify-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setSelectedHistoryDetails(null)}
            >
              Close
            </Button>
          </div>
        }
      >
        {selectedHistoryDetails && (
          <div className="space-y-5 text-xs text-[#1F2428] dark:text-[#EAECEE]">
            <div className="p-4 bg-[#F3F2EE] dark:bg-[#141619] rounded-xl border border-[#DDDAD0] dark:border-[#2B3038] space-y-2">
              <h4 className="font-display text-sm font-bold text-[#1F2428] dark:text-[#EAECEE]">
                {selectedHistoryDetails.meeting.title}
              </h4>
              {selectedHistoryDetails.meeting.description && (
                <p className="text-[#555D66] dark:text-[#A3AAB2]">
                  {selectedHistoryDetails.meeting.description}
                </p>
              )}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-2 text-[11px] border-t border-[#DDDAD0] dark:border-[#2B3038]">
                <div>
                  <span className="font-semibold text-[#555D66] dark:text-[#A3AAB2]">Host: </span>
                  <span>{selectedHistoryDetails.meeting.hostName}</span>
                </div>
                <div>
                  <span className="font-semibold text-[#555D66] dark:text-[#A3AAB2]">Your Role: </span>
                  <span className="capitalize">{selectedHistoryDetails.meeting.userRole}</span>
                </div>
                <div>
                  <span className="font-semibold text-[#555D66] dark:text-[#A3AAB2]">Status: </span>
                  <span>{getMeetingStatusMeta(selectedHistoryDetails.meeting.status).label}</span>
                </div>
                <div>
                  <span className="font-semibold text-[#555D66] dark:text-[#A3AAB2]">Actual Duration: </span>
                  <span>{selectedHistoryDetails.meeting.formattedDuration}</span>
                </div>
              </div>
            </div>

            <div>
              <h4 className="font-bold text-xs text-[#1F2428] dark:text-[#EAECEE] mb-2 uppercase tracking-wider">
                Participant Attendance ({selectedHistoryDetails.participants.length})
              </h4>
              <div className="border border-[#DDDAD0] dark:border-[#2B3038] rounded-xl overflow-hidden divide-y divide-[#DDDAD0]/70 dark:divide-[#2B3038]">
                {selectedHistoryDetails.participants.map((p, idx) => (
                  <div key={idx} className="p-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-1 text-[11px]">
                    <div>
                      <span className="font-semibold text-[#1F2428] dark:text-[#EAECEE] block">
                        {p.displayName}
                      </span>
                      <span className="text-[10px] text-[#555D66] dark:text-[#A3AAB2] capitalize">
                        {p.role}
                      </span>
                    </div>
                    <div className="text-left sm:text-right text-[10px] text-[#555D66] dark:text-[#A3AAB2]">
                      {p.joinedAt ? (
                        <span>
                          Joined:{' '}
                          {new Date(p.joinedAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      ) : (
                        <span>Requested</span>
                      )}
                      {p.leftAt && (
                        <span className="block">
                          Left:{' '}
                          {new Date(p.leftAt).toLocaleTimeString([], {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h4 className="font-bold text-xs text-[#1F2428] dark:text-[#EAECEE] mb-2 uppercase tracking-wider">
                Lifecycle Audit Events
              </h4>
              <div className="space-y-2 border-l-2 border-[#2F6F68]/30 dark:border-[#5FA399]/30 pl-3 ml-2">
                {selectedHistoryDetails.timeline.map((entry, idx) => (
                  <div key={idx} className="relative pb-2 last:pb-0">
                    <span className="absolute -left-[19px] top-1 w-2.5 h-2.5 rounded-full bg-[#2F6F68] dark:bg-[#5FA399]" />
                    <div className="text-[11px]">
                      <span className="font-bold text-[#1F2428] dark:text-[#EAECEE]">
                        {entry.action}
                      </span>
                      {entry.details && (
                        <span className="text-[#555D66] dark:text-[#A3AAB2]"> — {entry.details}</span>
                      )}
                      <span className="text-[10px] text-[#636B74] dark:text-[#8A929B] block mt-0.5">
                        {new Date(entry.timestamp).toLocaleString([], {
                          dateStyle: 'short',
                          timeStyle: 'medium',
                        })}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}
      </ModalShell>

      {/* Delete Confirmation Modal */}
      <ModalShell
        variant="danger"
        isOpen={Boolean(deleteConfirmTargets)}
        onClose={() => {
          if (!isDeletingHistory) {
            setDeleteConfirmTargets(null);
          }
        }}
        title="Remove from History"
        titleId="remove-history-title"
        icon={<Trash2 className="w-4 h-4" aria-hidden="true" />}
        size="sm"
        className="max-w-md"
        closeLabel="Close remove confirmation dialog"
        disableClose={isDeletingHistory}
        initialFocusRef={cancelDeleteBtnRef}
        footer={
          <div className="flex items-center justify-end gap-2.5">
            <Button
              ref={cancelDeleteBtnRef}
              type="button"
              variant="outline"
              size="sm"
              disabled={isDeletingHistory}
              onClick={() => setDeleteConfirmTargets(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              disabled={isDeletingHistory}
              onClick={() => void handleConfirmDeleteHistory()}
              leftIcon={
                isDeletingHistory ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                )
              }
            >
              {isDeletingHistory ? 'Removing...' : 'Remove'}
            </Button>
          </div>
        }
      >
        {deleteConfirmTargets && (
          <div className="space-y-4">
            {deleteHistoryError && (
              <div role="alert" aria-live="assertive" className={cn('p-3 text-xs', STUDIO_ALERT_DANGER_CLASS)}>
                {deleteHistoryError}
              </div>
            )}

            <p className="text-xs sm:text-sm text-[#1F2428] dark:text-[#EAECEE] leading-relaxed">
              {deleteConfirmTargets.length === 1 ? (
                <>
                  Remove <strong>&ldquo;{deleteConfirmTargets[0].title}&rdquo;</strong> from your account history?
                </>
              ) : (
                <>
                  Remove <strong>{deleteConfirmTargets.length} selected meetings</strong> from your account history?
                </>
              )}
            </p>

            <div className="p-3 rounded-xl bg-[#F3F2EE] dark:bg-[#141619] border border-[#DDDAD0] dark:border-[#2B3038] space-y-1.5">
              {deleteConfirmTargets.slice(0, 3).map((item) => (
                <div key={item.id} className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-medium text-[#1F2428] dark:text-[#EAECEE] truncate">
                    {item.title}
                  </span>
                  <span className="font-mono text-[11px] text-[#2F6F68] dark:text-[#5FA399] shrink-0">
                    {item.meetingCode}
                  </span>
                </div>
              ))}
              {deleteConfirmTargets.length > 3 && (
                <p className="text-[11px] text-[#555D66] dark:text-[#8E96A0] pt-0.5">
                  +{deleteConfirmTargets.length - 3} more selected
                </p>
              )}
            </div>

            <p className="text-[11px] text-[#555D66] dark:text-[#8E96A0] leading-relaxed">
              This only removes records from your account. Other participants keep their copy unless they delete it too.
            </p>
          </div>
        )}
      </ModalShell>

      {/* Global Modals */}
      <ScheduleMeetingModal
        isOpen={isScheduleModalOpen}
        onClose={() => setIsScheduleModalOpen(false)}
        onMeetingScheduled={() => {
          void fetchUpcoming(1);
        }}
      />

      <RescheduleModal
        isOpen={Boolean(rescheduleMeeting)}
        onClose={() => setRescheduleMeeting(null)}
        meeting={rescheduleMeeting}
        onRescheduled={() => {
          void fetchUpcoming(upcomingPage);
          setRescheduleMeeting(null);
        }}
      />

      <CancelMeetingModal
        isOpen={Boolean(cancelMeeting)}
        onClose={() => setCancelMeeting(null)}
        meeting={cancelMeeting}
        onCancelled={() => {
          void fetchUpcoming(upcomingPage);
          setCancelMeeting(null);
        }}
      />

      <MeetingInvitationModal
        isOpen={Boolean(invitationCode)}
        onClose={() => setInvitationCode(null)}
        meetingCode={invitationCode}
      />

      <InstantMeetingModal
        isOpen={isInstantModalOpen}
        onClose={() => setIsInstantModalOpen(false)}
      />

      <JoinMeetingModal
        isOpen={isJoinModalOpen}
        onClose={() => setIsJoinModalOpen(false)}
      />
    </DashboardLayout>
  );
};

export default MeetingsPage;
