import React, { useEffect, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Check,
  Copy,
  Cpu,
  Lock,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Save,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import { apiRequest, formatCompactNumber, formatRelativeTime } from '../lib/api';
import type {
  AdminOverviewData,
  FreeServiceConfig,
  NavSection,
  SafeUser,
  TeamInvite,
  UserRole,
} from '../lib/types';

interface AdminViewProps {
  section: Extract<
    NavSection,
    'admin-panel' | 'admin-free-services' | 'admin-team' | 'admin-providers' | 'admin-analytics'
  >;
  currentUser: SafeUser | null;
  onSelectSection: (section: NavSection) => void;
  onDataMutated: () => void;
}

const freeTierBadgeClass = (status: FreeServiceConfig['freeTierStatus']) => {
  switch (status) {
    case 'Verified Free':
    case 'Built-in Free':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    case 'Paid Only (Blocked)':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
    case 'Disabled':
      return 'bg-slate-700/40 text-slate-400 border-slate-700';
    default:
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
  }
};

const apiStatusBadgeClass = (status: FreeServiceConfig['apiStatus']) => {
  switch (status) {
    case 'Connected':
      return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35';
    case 'Setup Required':
      return 'bg-amber-500/15 text-amber-300 border-amber-500/35';
    case 'Rate Limited':
    case 'Quota Exhausted':
    case 'Error':
      return 'bg-rose-500/15 text-rose-300 border-rose-500/35';
    default:
      return 'bg-slate-800 text-slate-400 border-slate-700';
  }
};

const rateStatusTextClass = (status: FreeServiceConfig['rateLimitStatus']) => {
  switch (status) {
    case 'Healthy':
      return 'text-emerald-300';
    case 'Approaching Limit':
      return 'text-amber-300';
    case 'Rate Limited':
    case 'Quota Exhausted':
    case 'Blocked':
      return 'text-rose-300';
  }
};

export const AdminView: React.FC<AdminViewProps> = ({
  section,
  currentUser,
  onSelectSection,
  onDataMutated,
}) => {
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Team invite form
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteName, setInviteName] = useState('');
  const [inviteRole, setInviteRole] = useState<UserRole>('Team Member');
  const [inviteSubmitting, setInviteSubmitting] = useState(false);
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  // Provider settings form
  const [tokenBudget, setTokenBudget] = useState(615_000);
  const [dailyRequestLimit, setDailyRequestLimit] = useState(200);
  const [usdBudget, setUsdBudget] = useState(0);
  const [rateLimit, setRateLimit] = useState(15);
  const [defaultTextModel, setDefaultTextModel] = useState('gemini-3.5-flash-lite');
  const [modelToggles, setModelToggles] = useState<Record<string, boolean>>({});
  const [savingProvider, setSavingProvider] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);

  // Free Services management state
  const [testingServiceId, setTestingServiceId] = useState<string | null>(null);
  const [togglingServiceId, setTogglingServiceId] = useState<string | null>(null);
  const [editingServiceId, setEditingServiceId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    providerName: '',
    serviceName: '',
    dailyLimit: 100,
    rateLimitPerMinute: 15,
    quotaNote: '',
    endpointNote: '',
  });
  const [savingEdit, setSavingEdit] = useState(false);
  const [serviceNotice, setServiceNotice] = useState<string | null>(null);

  // Add new free service form
  const [newProviderName, setNewProviderName] = useState('');
  const [newServiceName, setNewServiceName] = useState('');
  const [newCategory, setNewCategory] = useState<FreeServiceConfig['category']>('other');
  const [newModelId, setNewModelId] = useState('');
  const [newDailyLimit, setNewDailyLimit] = useState(100);
  const [newRpm, setNewRpm] = useState(10);
  const [newQuotaNote, setNewQuotaNote] = useState('');
  const [newEndpointNote, setNewEndpointNote] = useState('');
  const [addingService, setAddingService] = useState(false);

  const isSuperAdmin = currentUser?.role === 'Super Admin';
  const isFreeOnly = (data?.aiUsageMode || 'FREE_ONLY') === 'FREE_ONLY';

  const loadAdmin = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<AdminOverviewData>('/api/admin/overview');
      setData(res);
      const prov = res.providers[0];
      if (prov) {
        setTokenBudget(prov.monthlyTokenBudget);
        setDailyRequestLimit(prov.dailyRequestLimit || 200);
        setUsdBudget(prov.monthlyUsdBudget);
        setRateLimit(prov.rateLimitPerMinute);
        setDefaultTextModel(prov.defaultTextModel);
      }
      const toggles: Record<string, boolean> = {};
      for (const m of res.models) toggles[m.id] = m.enabled;
      setModelToggles(toggles);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin panel.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadAdmin();
  }, [section]);

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!inviteEmail.trim()) return;
    setInviteSubmitting(true);
    setError(null);
    try {
      const res = await apiRequest<{ invite: TeamInvite }>('/api/admin/invites', {
        method: 'POST',
        body: { email: inviteEmail.trim(), name: inviteName.trim(), role: inviteRole },
      });
      setData((prev) => (prev ? { ...prev, invites: [res.invite, ...prev.invites] } : prev));
      setInviteEmail('');
      setInviteName('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invite creation failed.');
    } finally {
      setInviteSubmitting(false);
    }
  };

  const handleUpdateMember = async (
    userId: string,
    patch: { role?: UserRole; active?: boolean }
  ) => {
    setError(null);
    try {
      const res = await apiRequest<{ user: SafeUser }>(`/api/admin/team/${userId}`, {
        method: 'PATCH',
        body: patch,
      });
      setData((prev) =>
        prev
          ? { ...prev, users: prev.users.map((u) => (u.id === res.user.id ? res.user : u)) }
          : prev
      );
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Update failed.');
    }
  };

  const handleSaveProviders = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProvider(true);
    setSaveNotice(null);
    setError(null);
    try {
      await apiRequest('/api/admin/providers', {
        method: 'PATCH',
        body: {
          defaultTextModel,
          monthlyTokenBudget: Number(tokenBudget),
          dailyRequestLimit: Number(dailyRequestLimit),
          monthlyUsdBudget: isFreeOnly ? 0 : Number(usdBudget),
          rateLimitPerMinute: Number(rateLimit),
          modelToggles,
        },
      });
      setSaveNotice('Provider configuration, daily safety caps, and free-tier rules saved.');
      onDataMutated();
      await loadAdmin();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update provider settings.');
    } finally {
      setSavingProvider(false);
    }
  };

  const handleTestFreeService = async (serviceId: string) => {
    setTestingServiceId(serviceId);
    setError(null);
    setServiceNotice(null);
    try {
      const res = await apiRequest<{ service: FreeServiceConfig; ok: boolean }>(
        `/api/admin/free-services/${serviceId}/test`,
        { method: 'POST' }
      );
      setData((prev) =>
        prev
          ? {
              ...prev,
              freeServices: prev.freeServices.map((s) =>
                s.id === res.service.id ? res.service : s
              ),
            }
          : prev
      );
      setServiceNotice(
        `${res.service.serviceName}: ${res.service.lastTestMessage || res.service.apiStatus}`
      );
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Connection test failed.');
    } finally {
      setTestingServiceId(null);
    }
  };

  const handleToggleFreeService = async (svc: FreeServiceConfig) => {
    setTogglingServiceId(svc.id);
    setError(null);
    setServiceNotice(null);
    try {
      const res = await apiRequest<{ service: FreeServiceConfig }>(
        `/api/admin/free-services/${svc.id}`,
        {
          method: 'PATCH',
          body: { enabled: !svc.enabled },
        }
      );
      setData((prev) =>
        prev
          ? {
              ...prev,
              freeServices: prev.freeServices.map((s) =>
                s.id === res.service.id ? res.service : s
              ),
            }
          : prev
      );
      setServiceNotice(
        `${res.service.serviceName} is now ${res.service.enabled ? 'enabled' : 'disabled'}.`
      );
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update service status.');
    } finally {
      setTogglingServiceId(null);
    }
  };

  const startEditService = (svc: FreeServiceConfig) => {
    setEditingServiceId(svc.id);
    setEditForm({
      providerName: svc.providerName,
      serviceName: svc.serviceName,
      dailyLimit: svc.dailyLimit,
      rateLimitPerMinute: svc.rateLimitPerMinute,
      quotaNote: svc.quotaNote,
      endpointNote: svc.endpointNote || '',
    });
  };

  const handleSaveServiceEdit = async (serviceId: string) => {
    setSavingEdit(true);
    setError(null);
    setServiceNotice(null);
    try {
      const res = await apiRequest<{ service: FreeServiceConfig }>(
        `/api/admin/free-services/${serviceId}`,
        {
          method: 'PATCH',
          body: {
            providerName: editForm.providerName,
            serviceName: editForm.serviceName,
            dailyLimit: Number(editForm.dailyLimit),
            rateLimitPerMinute: Number(editForm.rateLimitPerMinute),
            quotaNote: editForm.quotaNote,
            endpointNote: editForm.endpointNote,
          },
        }
      );
      setData((prev) =>
        prev
          ? {
              ...prev,
              freeServices: prev.freeServices.map((s) =>
                s.id === res.service.id ? res.service : s
              ),
            }
          : prev
      );
      setEditingServiceId(null);
      setServiceNotice(`Updated limits for ${res.service.serviceName}.`);
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save service changes.');
    } finally {
      setSavingEdit(false);
    }
  };

  const handleDeleteFreeService = async (svc: FreeServiceConfig) => {
    setError(null);
    setServiceNotice(null);
    try {
      await apiRequest(`/api/admin/free-services/${svc.id}`, { method: 'DELETE' });
      setData((prev) =>
        prev
          ? { ...prev, freeServices: prev.freeServices.filter((s) => s.id !== svc.id) }
          : prev
      );
      setServiceNotice(`Removed custom free service "${svc.serviceName}".`);
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete service.');
    }
  };

  const handleAddFreeService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newProviderName.trim() || !newServiceName.trim()) return;
    setAddingService(true);
    setError(null);
    setServiceNotice(null);
    try {
      const res = await apiRequest<{ service: FreeServiceConfig }>('/api/admin/free-services', {
        method: 'POST',
        body: {
          providerName: newProviderName.trim(),
          serviceName: newServiceName.trim(),
          category: newCategory,
          billingTier: 'free',
          modelId: newModelId.trim() || undefined,
          dailyLimit: Number(newDailyLimit),
          rateLimitPerMinute: Number(newRpm),
          quotaNote: newQuotaNote.trim() || undefined,
          endpointNote: newEndpointNote.trim() || undefined,
        },
      });
      setData((prev) =>
        prev ? { ...prev, freeServices: [...prev.freeServices, res.service] } : prev
      );
      setNewProviderName('');
      setNewServiceName('');
      setNewCategory('other');
      setNewModelId('');
      setNewDailyLimit(100);
      setNewRpm(10);
      setNewQuotaNote('');
      setNewEndpointNote('');
      setServiceNotice(`Added free service "${res.service.serviceName}".`);
      onDataMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add free service.');
    } finally {
      setAddingService(false);
    }
  };

  const handleCopyInvite = async (code: string) => {
    try {
      await navigator.clipboard.writeText(code);
      setCopiedCode(code);
      setTimeout(() => setCopiedCode(null), 1800);
    } catch {
      // ignore
    }
  };

  if (currentUser && currentUser.role === 'Team Member') {
    return (
      <div className="osbd-panel rounded-2xl p-10 text-center max-w-lg mx-auto my-12 space-y-3">
        <ShieldAlert className="w-10 h-10 text-amber-400 mx-auto" />
        <h2 className="font-display text-lg font-bold text-white">Administrator Access Required</h2>
        <p className="text-xs text-slate-400 leading-relaxed">
          Role-based access control is enforced on the server. Only Super Admin and Admin accounts can manage OSBD team members, providers, free services, and audit logs.
        </p>
      </div>
    );
  }

  // Category breakdown for Analytics tab
  const categoryTotals = (data?.usageRecords || []).reduce<
    Record<string, { reqs: number; tokens: number; cost: number }>
  >((acc, rec) => {
    if (!acc[rec.category]) acc[rec.category] = { reqs: 0, tokens: 0, cost: 0 };
    acc[rec.category].reqs += 1;
    acc[rec.category].tokens += rec.totalTokens;
    acc[rec.category].cost += rec.estimatedCostUsd;
    return acc;
  }, {});

  return (
    <div className="space-y-5">
      {/* Admin Sub-Navigation Bar */}
      <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1.5 p-1.5 rounded-2xl bg-[#0C1324] border border-slate-800 w-full sm:w-fit">
        {(
          [
            { id: 'admin-panel', label: 'Overview & Logs', icon: Shield },
            { id: 'admin-free-services', label: 'Free Services', icon: Plug },
            { id: 'admin-team', label: 'Team Management', icon: Users },
            { id: 'admin-providers', label: 'Provider Settings', icon: Cpu },
            { id: 'admin-analytics', label: 'Analytics', icon: BarChart3 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onSelectSection(tab.id)}
              className={`px-2.5 sm:px-3.5 min-h-[40px] py-2 rounded-xl text-[11.5px] sm:text-xs font-semibold inline-flex items-center justify-center sm:justify-start gap-1.5 sm:gap-2 transition-colors whitespace-nowrap ${
                active ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {error && (
        <div className="p-3.5 rounded-xl bg-rose-500/15 border border-rose-500/30 text-xs text-rose-200 flex items-center gap-2">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {loading && !data ? (
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-32 rounded-2xl bg-slate-800/40 animate-pulse" />
          ))}
        </div>
      ) : data ? (
        <>
          {/* TAB 1: ADMIN PANEL OVERVIEW, AUDIT LOGS & ERROR LOGS */}
          {section === 'admin-panel' && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="osbd-panel rounded-2xl p-5">
                  <div className="text-xs text-slate-400">Active OSBD Members</div>
                  <div className="font-display text-2xl font-bold text-white mt-1 tabular-nums">
                    {data.users.filter((u) => u.active).length} / {data.users.length}
                  </div>
                </div>
                <div className="osbd-panel rounded-2xl p-5">
                  <div className="text-xs text-slate-400">Active Free Models</div>
                  <div className="font-display text-2xl font-bold text-white mt-1 tabular-nums">
                    {data.models.filter((m) => m.enabled && m.tier === 'free').length}
                  </div>
                </div>
                <div className="osbd-panel rounded-2xl p-5">
                  <div className="text-xs text-slate-400">Daily Cost Protection</div>
                  <div className="font-display text-2xl font-bold text-emerald-300 mt-1 tabular-nums">
                    {data.costProtection.dailyRequestsUsed} / {data.costProtection.dailyRequestLimit}
                  </div>
                </div>
                <div className="osbd-panel rounded-2xl p-5">
                  <div className="text-xs text-slate-400">Logged API Errors</div>
                  <div className="font-display text-2xl font-bold text-white mt-1 tabular-nums">
                    {data.errorLogs.length}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
                {/* Audit Log */}
                <section className="osbd-panel rounded-2xl overflow-hidden">
                  <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold text-white">Security Audit Log</h3>
                    <span className="text-xs font-mono text-slate-500">
                      {data.auditLogs.length} events
                    </span>
                  </div>
                  <div className="divide-y divide-slate-800/70 max-h-96 overflow-y-auto">
                    {data.auditLogs.map((log) => (
                      <div
                        key={log.id}
                        className="px-4 sm:px-5 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 sm:gap-3 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="font-mono text-slate-200 truncate">{log.action}</div>
                          <div className="text-slate-500 mt-0.5 truncate">
                            {log.actorName} ({log.actorRole}) · {log.target}
                          </div>
                        </div>
                        <div className="flex sm:flex-col items-center sm:items-end justify-between sm:justify-start gap-2 sm:gap-0 shrink-0">
                          <div
                            className={
                              log.outcome === 'success'
                                ? 'text-emerald-400'
                                : log.outcome === 'denied'
                                  ? 'text-amber-400'
                                  : 'text-rose-400'
                            }
                          >
                            {log.outcome}
                          </div>
                          <div className="text-[11px] text-slate-500 tabular-nums">
                            {formatRelativeTime(log.createdAt)}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Error Logs */}
                <section className="osbd-panel rounded-2xl overflow-hidden">
                  <div className="px-4 sm:px-5 py-4 border-b border-slate-800 flex items-center justify-between">
                    <h3 className="font-display text-sm font-bold text-white">API Error Monitor</h3>
                    <span className="text-xs font-mono text-slate-500">
                      {data.errorLogs.length} errors
                    </span>
                  </div>
                  {data.errorLogs.length === 0 ? (
                    <div className="p-10 text-center text-xs text-slate-500">
                      Zero backend API errors recorded.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-800/70 max-h-96 overflow-y-auto">
                      {data.errorLogs.map((errLog) => (
                        <div key={errLog.id} className="px-4 sm:px-5 py-3 space-y-1 text-xs">
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-mono text-rose-300 break-all">
                              HTTP {errLog.statusCode} · {errLog.endpoint}
                            </span>
                            <span className="text-[11px] text-slate-500 tabular-nums shrink-0">
                              {formatRelativeTime(errLog.createdAt)}
                            </span>
                          </div>
                          <p className="text-slate-300 break-words">{errLog.message}</p>
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            </div>
          )}

          {/* TAB 2: FREE SERVICES MANAGEMENT */}
          {section === 'admin-free-services' && (
            <div className="space-y-5">
              {/* Global Cost Protection Banner */}
              <section className="osbd-panel rounded-2xl p-5 space-y-4 border border-emerald-500/25">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2 text-xs font-semibold text-emerald-300">
                      <ShieldCheck className="w-4 h-4 shrink-0" />
                      <span>Global Mode: AI_USAGE_MODE = {data.aiUsageMode} (Locked)</span>
                    </div>
                    <h2 className="font-display text-base font-bold text-white">
                      Free Services & Cost Protection Registry
                    </h2>
                    <p className="text-xs text-slate-400 max-w-3xl leading-relaxed">
                      All paid API calls, paid models, and automatic billing upgrades are blocked at the server gate.
                      Exact provider remaining quotas are never fabricated when the upstream API does not expose them; local daily safety caps enforce protection instead.
                    </p>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 shrink-0">
                    <div className="px-3.5 py-2.5 rounded-xl bg-[#080D1B] border border-slate-800">
                      <div className="text-[11px] text-slate-400">Daily Requests</div>
                      <div className="text-sm font-bold text-white font-mono tabular-nums mt-0.5">
                        {data.costProtection.dailyRequestsUsed} / {data.costProtection.dailyRequestLimit}
                      </div>
                    </div>
                    <div className="px-3.5 py-2.5 rounded-xl bg-[#080D1B] border border-slate-800">
                      <div className="text-[11px] text-slate-400">Paid Models Blocked</div>
                      <div className="text-sm font-bold text-rose-300 font-mono tabular-nums mt-0.5">
                        {data.costProtection.blockedPaidModelsCount} blocked
                      </div>
                    </div>
                    <div className="col-span-2 sm:col-span-1 px-3.5 py-2.5 rounded-xl bg-[#080D1B] border border-slate-800">
                      <div className="text-[11px] text-slate-400">Monthly Spend Cap</div>
                      <div className="text-sm font-bold text-emerald-300 font-mono tabular-nums mt-0.5">
                        $0.00 (Free Only)
                      </div>
                    </div>
                  </div>
                </div>

                {data.costProtection.warnings.length > 0 && (
                  <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 space-y-1">
                    {data.costProtection.warnings.map((w, i) => (
                      <div key={i} className="text-xs text-amber-200 flex items-center gap-2">
                        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}

                {!isSuperAdmin && (
                  <div className="p-3 rounded-xl bg-slate-900/80 border border-slate-800 text-xs text-slate-300 flex items-center gap-2">
                    <Lock className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                    <span>
                      Read-only view for Admin role. Super Admin privileges are required to add, edit, test, enable, or disable free service configurations.
                    </span>
                  </div>
                )}
              </section>

              {serviceNotice && (
                <div className="p-3.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-200 flex items-center gap-2">
                  <Activity className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>{serviceNotice}</span>
                </div>
              )}

              {/* Services List */}
              <section className="space-y-3">
                {data.freeServices.map((svc) => {
                  const isEditing = editingServiceId === svc.id;
                  const isPaidBlocked = svc.freeTierStatus === 'Paid Only (Blocked)';
                  const isTesting = testingServiceId === svc.id;
                  const isToggling = togglingServiceId === svc.id;

                  return (
                    <article
                      key={svc.id}
                      className="osbd-panel rounded-2xl p-5 space-y-4 border border-slate-800/90"
                    >
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                        {/* Identity & Badges */}
                        <div className="space-y-2 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] font-mono uppercase tracking-wider px-2 py-0.5 rounded bg-slate-800 text-slate-300 border border-slate-700">
                              {svc.providerName}
                            </span>
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md border ${freeTierBadgeClass(svc.freeTierStatus)}`}
                            >
                              {svc.freeTierStatus}
                            </span>
                            <span
                              className={`text-[11px] font-semibold px-2.5 py-0.5 rounded-md border ${apiStatusBadgeClass(svc.apiStatus)}`}
                            >
                              API: {svc.apiStatus}
                            </span>
                            {!svc.enabled && (
                              <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-slate-800 text-slate-400 border border-slate-700">
                                Disabled
                              </span>
                            )}
                          </div>

                          <div>
                            <h3 className="font-display text-sm font-bold text-white">
                              {svc.serviceName}
                              {svc.modelId && (
                                <span className="ml-2 text-xs font-mono font-normal text-blue-300">
                                  ({svc.modelId})
                                </span>
                              )}
                            </h3>
                            {svc.endpointNote && (
                              <p className="text-xs text-slate-400 mt-0.5">{svc.endpointNote}</p>
                            )}
                          </div>
                        </div>

                        {/* Super Admin Action Buttons */}
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            disabled={!isSuperAdmin || isTesting}
                            onClick={() => handleTestFreeService(svc.id)}
                            className="px-3 py-2 min-h-[36px] rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs font-semibold text-slate-200 inline-flex items-center gap-1.5 disabled:opacity-45 transition-colors"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${isTesting ? 'animate-spin' : ''}`} />
                            <span>{isTesting ? 'Testing…' : 'Test Connection'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={!isSuperAdmin || isToggling || (isFreeOnly && isPaidBlocked)}
                            onClick={() => handleToggleFreeService(svc)}
                            title={
                              isFreeOnly && isPaidBlocked
                                ? 'Blocked in FREE_ONLY mode'
                                : svc.enabled
                                  ? 'Disable service'
                                  : 'Enable service'
                            }
                            className={`px-3 py-2 min-h-[36px] rounded-xl border text-xs font-semibold transition-colors disabled:opacity-45 ${
                              svc.enabled
                                ? 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300 hover:bg-rose-500/15 hover:border-rose-500/35 hover:text-rose-200'
                                : 'bg-slate-800 border-slate-700 text-slate-300 hover:bg-emerald-500/15 hover:border-emerald-500/35 hover:text-emerald-200'
                            }`}
                          >
                            {isToggling ? 'Updating…' : svc.enabled ? 'Enabled' : 'Disabled'}
                          </button>

                          <button
                            type="button"
                            disabled={!isSuperAdmin}
                            onClick={() =>
                              isEditing ? setEditingServiceId(null) : startEditService(svc)
                            }
                            className="px-3 py-2 min-h-[36px] rounded-xl bg-[#080D1B] hover:bg-slate-800 border border-slate-700 text-xs font-medium text-slate-300 inline-flex items-center gap-1.5 disabled:opacity-45"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>{isEditing ? 'Cancel' : 'Edit'}</span>
                          </button>

                          {svc.id.startsWith('custom-') && (
                            <button
                              type="button"
                              disabled={!isSuperAdmin}
                              onClick={() => handleDeleteFreeService(svc)}
                              className="p-2 min-h-[36px] min-w-[36px] rounded-xl bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/30 text-rose-300 inline-flex items-center justify-center disabled:opacity-45"
                              title="Remove custom service"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      </div>

                      {/* Telemetry & Quota Details Grid */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 pt-1">
                        <div className="p-3 rounded-xl bg-[#080D1B] border border-slate-800/90">
                          <div className="text-[11px] text-slate-500">Usage Today</div>
                          <div className="text-xs font-mono font-semibold text-white mt-1 tabular-nums">
                            {svc.dailyLimit > 0
                              ? `${svc.usedToday} / ${svc.dailyLimit} req today`
                              : `${svc.usedToday} req (cap 0)`}
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-[#080D1B] border border-slate-800/90">
                          <div className="text-[11px] text-slate-500">Remaining Quota</div>
                          <div className="text-xs font-medium text-slate-200 mt-1">
                            {svc.remainingQuotaVerified
                              ? 'Local / client-side (no upstream quota)'
                              : 'Not exposed by provider — local cap enforced'}
                          </div>
                          <div className="text-[11px] text-slate-400 mt-1 leading-snug">
                            {svc.quotaNote}
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-[#080D1B] border border-slate-800/90">
                          <div className="text-[11px] text-slate-500">Rate-Limit Status</div>
                          <div
                            className={`text-xs font-semibold mt-1 ${rateStatusTextClass(svc.rateLimitStatus)}`}
                          >
                            {svc.rateLimitStatus}
                            {svc.rateLimitPerMinute > 0 && (
                              <span className="ml-1.5 font-mono text-slate-400 font-normal">
                                ({svc.rateLimitPerMinute} rpm cap)
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="p-3 rounded-xl bg-[#080D1B] border border-slate-800/90">
                          <div className="text-[11px] text-slate-500">Last Connection Test</div>
                          <div className="text-xs font-medium text-slate-200 mt-1 tabular-nums">
                            {svc.lastTestedAt ? formatRelativeTime(svc.lastTestedAt) : 'Not tested yet'}
                          </div>
                          {svc.lastTestMessage && (
                            <div className="text-[11px] text-slate-400 mt-1 leading-snug">
                              {svc.lastTestMessage}
                            </div>
                          )}
                        </div>
                      </div>

                      {/* Inline Edit Form (Super Admin) */}
                      {isEditing && isSuperAdmin && (
                        <div className="p-4 rounded-xl bg-[#080D1B] border border-blue-500/35 space-y-3">
                          <div className="text-xs font-semibold text-blue-300">
                            Update Free Service Configuration
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                            {svc.editable && (
                              <>
                                <div>
                                  <label className="block text-[11px] text-slate-400 mb-1">
                                    Provider Name
                                  </label>
                                  <input
                                    type="text"
                                    value={editForm.providerName}
                                    onChange={(e) =>
                                      setEditForm((p) => ({ ...p, providerName: e.target.value }))
                                    }
                                    className="w-full px-3 py-2 rounded-lg bg-[#0C1324] border border-slate-700 text-xs text-white"
                                  />
                                </div>
                                <div>
                                  <label className="block text-[11px] text-slate-400 mb-1">
                                    Service Name
                                  </label>
                                  <input
                                    type="text"
                                    value={editForm.serviceName}
                                    onChange={(e) =>
                                      setEditForm((p) => ({ ...p, serviceName: e.target.value }))
                                    }
                                    className="w-full px-3 py-2 rounded-lg bg-[#0C1324] border border-slate-700 text-xs text-white"
                                  />
                                </div>
                              </>
                            )}
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">
                                Daily Safety Cap (req/day)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={50000}
                                value={editForm.dailyLimit}
                                onChange={(e) =>
                                  setEditForm((p) => ({
                                    ...p,
                                    dailyLimit: Number(e.target.value),
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-lg bg-[#0C1324] border border-slate-700 text-xs font-mono text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">
                                Rate Limit (RPM)
                              </label>
                              <input
                                type="number"
                                min={0}
                                max={500}
                                value={editForm.rateLimitPerMinute}
                                onChange={(e) =>
                                  setEditForm((p) => ({
                                    ...p,
                                    rateLimitPerMinute: Number(e.target.value),
                                  }))
                                }
                                className="w-full px-3 py-2 rounded-lg bg-[#0C1324] border border-slate-700 text-xs font-mono text-white"
                              />
                            </div>
                          </div>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">
                                Quota Disclosure Note
                              </label>
                              <input
                                type="text"
                                value={editForm.quotaNote}
                                onChange={(e) =>
                                  setEditForm((p) => ({ ...p, quotaNote: e.target.value }))
                                }
                                className="w-full px-3 py-2 rounded-lg bg-[#0C1324] border border-slate-700 text-xs text-white"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] text-slate-400 mb-1">
                                Endpoint / Model Note
                              </label>
                              <input
                                type="text"
                                value={editForm.endpointNote}
                                onChange={(e) =>
                                  setEditForm((p) => ({ ...p, endpointNote: e.target.value }))
                                }
                                className="w-full px-3 py-2 rounded-lg bg-[#0C1324] border border-slate-700 text-xs text-white"
                              />
                            </div>
                          </div>
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              disabled={savingEdit}
                              onClick={() => handleSaveServiceEdit(svc.id)}
                              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                            >
                              <Save className="w-3.5 h-3.5" />
                              <span>{savingEdit ? 'Saving…' : 'Save Changes'}</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingServiceId(null)}
                              className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-medium"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      )}
                    </article>
                  );
                })}
              </section>

              {/* Add Free Service Configuration Form (Super Admin) */}
              <section className="osbd-panel rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Plus className="w-4 h-4 text-blue-400" />
                    <h3 className="font-display text-sm font-bold text-white">
                      Add Free Service Configuration
                    </h3>
                  </div>
                  <span className="text-[11px] font-mono px-2.5 py-1 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-300">
                    Billing Tier: Free Only (Paid entries blocked)
                  </span>
                </div>

                <form onSubmit={handleAddFreeService} className="space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">Provider Name</label>
                      <input
                        type="text"
                        required
                        disabled={!isSuperAdmin}
                        value={newProviderName}
                        onChange={(e) => setNewProviderName(e.target.value)}
                        placeholder="e.g. Supabase Free Tier"
                        className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs text-white disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">Service Name</label>
                      <input
                        type="text"
                        required
                        disabled={!isSuperAdmin}
                        value={newServiceName}
                        onChange={(e) => setNewServiceName(e.target.value)}
                        placeholder="e.g. Postgres Metadata Store"
                        className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs text-white disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">Category</label>
                      <select
                        disabled={!isSuperAdmin}
                        value={newCategory}
                        onChange={(e) =>
                          setNewCategory(e.target.value as FreeServiceConfig['category'])
                        }
                        className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs text-white disabled:opacity-50"
                      >
                        <option value="llm">LLM / Chat</option>
                        <option value="research">Research / Search</option>
                        <option value="image">Image Analysis</option>
                        <option value="database">Free Database / Storage</option>
                        <option value="sandbox">Code Sandbox</option>
                        <option value="other">Other Free Utility</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        Model ID (optional)
                      </label>
                      <input
                        type="text"
                        disabled={!isSuperAdmin}
                        value={newModelId}
                        onChange={(e) => setNewModelId(e.target.value)}
                        placeholder="e.g. gemini-3.5-flash-lite"
                        className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs font-mono text-white disabled:opacity-50"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        Daily Request Cap
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={50000}
                        disabled={!isSuperAdmin}
                        value={newDailyLimit}
                        onChange={(e) => setNewDailyLimit(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs font-mono text-white disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">Rate Limit (RPM)</label>
                      <input
                        type="number"
                        min={1}
                        max={500}
                        disabled={!isSuperAdmin}
                        value={newRpm}
                        onChange={(e) => setNewRpm(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs font-mono text-white disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        Quota Note (optional)
                      </label>
                      <input
                        type="text"
                        disabled={!isSuperAdmin}
                        value={newQuotaNote}
                        onChange={(e) => setNewQuotaNote(e.target.value)}
                        placeholder="500MB free storage cap"
                        className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs text-white disabled:opacity-50"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-slate-300 mb-1">
                        Endpoint Note (optional)
                      </label>
                      <input
                        type="text"
                        disabled={!isSuperAdmin}
                        value={newEndpointNote}
                        onChange={(e) => setNewEndpointNote(e.target.value)}
                        placeholder="Server env secret only"
                        className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs text-white disabled:opacity-50"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={!isSuperAdmin || addingService}
                    className="px-5 py-2.5 min-h-[40px] rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-45"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>{addingService ? 'Adding Free Service…' : 'Register Free Service'}</span>
                  </button>
                </form>
              </section>
            </div>
          )}

          {/* TAB 3: TEAM MANAGEMENT & INVITE-ONLY ONBOARDING */}
          {section === 'admin-team' && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-5">
              {/* Member Roster */}
              <section className="xl:col-span-8 osbd-panel rounded-2xl overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between">
                  <div>
                    <h3 className="font-display text-sm font-bold text-white">OSBD Team Directory</h3>
                    <p className="text-xs text-slate-400">
                      Assign roles and activate or deactivate authorized accounts.
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-400">{data.users.length} users</span>
                </div>

                <div className="divide-y divide-slate-800/70">
                  {data.users.map((member) => (
                    <div
                      key={member.id}
                      className="px-5 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-white flex items-center gap-2">
                          <span>{member.name}</span>
                          {!member.active && (
                            <span className="text-[11px] text-rose-400 font-normal">Deactivated</span>
                          )}
                        </div>
                        <div className="text-xs text-slate-400 font-mono">{member.email}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{member.title}</div>
                      </div>

                      <div className="flex items-center gap-2.5 shrink-0">
                        <select
                          value={member.role}
                          disabled={member.id === currentUser?.id}
                          onChange={(e) =>
                            handleUpdateMember(member.id, { role: e.target.value as UserRole })
                          }
                          aria-label={`Role for ${member.name}`}
                          className="rounded-lg bg-[#080D1B] border border-slate-700 px-2.5 py-1.5 text-xs text-white disabled:opacity-50"
                        >
                          <option value="Super Admin">Super Admin</option>
                          <option value="Admin">Admin</option>
                          <option value="Team Member">Team Member</option>
                        </select>

                        <button
                          type="button"
                          disabled={member.id === currentUser?.id}
                          onClick={() => handleUpdateMember(member.id, { active: !member.active })}
                          className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors disabled:opacity-40 ${
                            member.active
                              ? 'bg-slate-800 border-slate-700 text-slate-200 hover:bg-rose-500/15 hover:text-rose-300 hover:border-rose-500/35'
                              : 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300'
                          }`}
                        >
                          {member.active ? 'Deactivate' : 'Activate'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              {/* Invite Generator */}
              <section className="xl:col-span-4 osbd-panel rounded-2xl p-5 space-y-4 h-fit">
                <div className="flex items-center gap-2">
                  <UserPlus className="w-4 h-4 text-blue-400" />
                  <h3 className="font-display text-sm font-bold text-white">Invite Team Member</h3>
                </div>
                <p className="text-xs text-slate-400">
                  Public sign-up is disabled. Generate a single-use 7-day invite code for new OSBD staff.
                </p>

                <form onSubmit={handleCreateInvite} className="space-y-3">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Full Name</label>
                    <input
                      type="text"
                      value={inviteName}
                      onChange={(e) => setInviteName(e.target.value)}
                      placeholder="Farhan Chowdhury"
                      className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Work Email</label>
                    <input
                      type="email"
                      required
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="farhan@osbd.agency"
                      className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs text-white focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1">Role</label>
                    <select
                      value={inviteRole}
                      onChange={(e) => setInviteRole(e.target.value as UserRole)}
                      className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-xs text-white"
                    >
                      <option value="Team Member">Team Member</option>
                      <option value="Admin">Admin</option>
                      {currentUser?.role === 'Super Admin' && (
                        <option value="Super Admin">Super Admin</option>
                      )}
                    </select>
                  </div>
                  <button
                    type="submit"
                    disabled={inviteSubmitting}
                    className="w-full py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold"
                  >
                    {inviteSubmitting ? 'Creating Invite…' : 'Generate Invite Code'}
                  </button>
                </form>

                {data.invites.length > 0 && (
                  <div className="pt-3 border-t border-slate-800 space-y-2">
                    <div className="text-xs font-semibold text-slate-300">Active Invites</div>
                    {data.invites.slice(0, 6).map((inv) => (
                      <div
                        key={inv.id}
                        className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="min-w-0">
                          <div className="text-slate-200 truncate">{inv.email}</div>
                          <div className="font-mono text-[11px] text-blue-300 mt-0.5">
                            {inv.code} · {inv.usedAt ? 'Used' : inv.role}
                          </div>
                        </div>
                        {!inv.usedAt && (
                          <button
                            type="button"
                            onClick={() => handleCopyInvite(inv.code)}
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                            title="Copy invite code"
                          >
                            {copiedCode === inv.code ? (
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}

          {/* TAB 4: PROVIDER SETTINGS & MODEL CATALOG (No API key input UI) */}
          {section === 'admin-providers' && (
            <form onSubmit={handleSaveProviders} className="space-y-5 max-w-4xl">
              <section className="osbd-panel rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-base font-bold text-white">
                      Google Gemini Provider Adapter ({isFreeOnly ? 'Free Tier Only' : 'V1'})
                    </h3>
                    <p className="text-xs text-slate-400 mt-0.5">
                      API credentials are managed exclusively through server environment secrets (Settings &gt; Secrets).
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-mono px-2.5 py-1 rounded-lg bg-emerald-500/10 text-emerald-300 border border-emerald-500/30">
                      {data.aiUsageMode}
                    </span>
                    <span
                      className={`text-xs font-semibold px-3 py-1 rounded-lg border ${
                        data.providerHealth[0]?.configured
                          ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35'
                          : 'bg-amber-500/15 text-amber-300 border-amber-500/35'
                      }`}
                    >
                      {data.providerHealth[0]?.status || 'Unknown'}
                    </span>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 pt-2">
                  <div>
                    <label className="block text-xs text-slate-300 mb-1.5">
                      Daily Request Cap
                    </label>
                    <input
                      type="number"
                      min={5}
                      max={5000}
                      step={10}
                      value={dailyRequestLimit}
                      onChange={(e) => setDailyRequestLimit(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-sm font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1.5">
                      Monthly Token Budget
                    </label>
                    <input
                      type="number"
                      min={10000}
                      step={5000}
                      value={tokenBudget}
                      onChange={(e) => setTokenBudget(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-sm font-mono text-white"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1.5">
                      Monthly Spend Cap (USD)
                    </label>
                    {isFreeOnly ? (
                      <div className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-emerald-500/30 text-sm font-mono text-emerald-300 flex items-center justify-between">
                        <span>$0.00</span>
                        <span className="text-[10px] uppercase tracking-wider text-emerald-400">
                          Locked
                        </span>
                      </div>
                    ) : (
                      <input
                        type="number"
                        min={0}
                        step={5}
                        value={usdBudget}
                        onChange={(e) => setUsdBudget(Number(e.target.value))}
                        className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-sm font-mono text-white"
                      />
                    )}
                  </div>
                  <div>
                    <label className="block text-xs text-slate-300 mb-1.5">
                      Rate Limit (req / min)
                    </label>
                    <input
                      type="number"
                      min={1}
                      max={200}
                      value={rateLimit}
                      onChange={(e) => setRateLimit(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl bg-[#080D1B] border border-slate-800 text-sm font-mono text-white"
                    />
                  </div>
                </div>
              </section>

              <section className="osbd-panel rounded-2xl p-6 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h3 className="font-display text-sm font-bold text-white">Model Catalog Controls</h3>
                    <p className="text-xs text-slate-400">
                      Only verified free-tier models can be enabled while AI_USAGE_MODE is locked to FREE_ONLY.
                    </p>
                  </div>
                  <select
                    value={defaultTextModel}
                    onChange={(e) => setDefaultTextModel(e.target.value)}
                    aria-label="Default text model"
                    className="w-full sm:w-auto max-w-full rounded-lg bg-[#080D1B] border border-slate-700 px-3 py-2 sm:py-1.5 text-xs text-white"
                  >
                    {data.models
                      .filter((m) => m.modality === 'text')
                      .map((m) => (
                        <option
                          key={m.id}
                          value={m.id}
                          disabled={isFreeOnly && m.tier === 'paid'}
                        >
                          Default: {m.displayName}
                          {m.tier === 'paid' ? ' (Paid — Blocked)' : ' (Free Tier)'}
                        </option>
                      ))}
                  </select>
                </div>

                <div className="divide-y divide-slate-800/70">
                  {data.models.map((m) => {
                    const paidLocked = isFreeOnly && m.tier === 'paid';
                    return (
                      <div key={m.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4">
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-white flex flex-wrap items-center gap-2">
                            <span>{m.displayName}</span>
                            <span className="text-xs font-mono text-slate-500">({m.id})</span>
                            {m.tier === 'free' ? (
                              <span className="text-[11px] px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                                {m.verifiedFree ? 'Verified Free Tier' : 'Free Tier'}
                              </span>
                            ) : (
                              <span className="text-[11px] px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30">
                                Paid Tier · Blocked in FREE_ONLY
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-slate-400 mt-0.5">
                            {m.description} · {m.modality.toUpperCase()}
                          </div>
                        </div>
                        <label
                          className={`inline-flex items-center gap-2 shrink-0 ${
                            paidLocked ? 'opacity-45 cursor-not-allowed' : 'cursor-pointer'
                          }`}
                        >
                          <input
                            type="checkbox"
                            disabled={paidLocked}
                            checked={paidLocked ? false : Boolean(modelToggles[m.id])}
                            onChange={(e) =>
                              setModelToggles((prev) => ({ ...prev, [m.id]: e.target.checked }))
                            }
                            className="w-4 h-4 accent-blue-600 rounded"
                          />
                          <span className="text-xs text-slate-300">
                            {paidLocked ? 'Blocked' : 'Enabled'}
                          </span>
                        </label>
                      </div>
                    );
                  })}
                </div>

                {saveNotice && (
                  <div className="p-3 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-xs text-emerald-300">
                    {saveNotice}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={savingProvider}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold inline-flex items-center gap-2"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>{savingProvider ? 'Saving Configuration…' : 'Save Provider Settings'}</span>
                </button>
              </section>

              {/* Future Paid Upgrade Architecture */}
              <section className="osbd-panel rounded-2xl p-5 border border-slate-800 space-y-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-blue-300">
                  <Lock className="w-3.5 h-3.5" />
                  <span>Future Paid Upgrade Architecture</span>
                </div>
                <p className="text-xs text-slate-400 leading-relaxed">
                  Paid providers and premium models (Gemini 4 Neon/Carbon, raster image generation, Veo/Omni video) are isolated inside the backend ProviderRegistry and AIModelConfig schema with billingTier metadata. All paid endpoints remain strictly disabled with $0.00 spend caps while AI_USAGE_MODE is locked to FREE_ONLY. In the future, a Super Admin can explicitly enable paid services after reviewing billing and quotas without rebuilding the workspace.
                </p>
              </section>
            </form>
          )}

          {/* TAB 5: AGENCY ANALYTICS */}
          {section === 'admin-analytics' && (
            <div className="space-y-5">
              <section className="osbd-panel rounded-2xl p-6 space-y-4">
                <h3 className="font-display text-sm font-bold text-white">
                  Usage Breakdown by Studio Module
                </h3>
                {Object.keys(categoryTotals).length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center">
                    No API telemetry recorded yet. Studio breakdowns populate automatically as team members run tasks.
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                    {Object.entries(categoryTotals).map(([cat, stats]) => (
                      <div
                        key={cat}
                        className="p-4 rounded-xl bg-slate-900/75 border border-slate-800 space-y-1.5"
                      >
                        <div className="text-xs font-semibold text-blue-300 capitalize">
                          {cat} Studio
                        </div>
                        <div className="font-display text-xl font-bold text-white tabular-nums">
                          {stats.reqs} requests
                        </div>
                        <div className="text-xs text-slate-400 font-mono tabular-nums">
                          {formatCompactNumber(stats.tokens)} tokens · ${stats.cost.toFixed(4)}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </>
      ) : null}
    </div>
  );
};
