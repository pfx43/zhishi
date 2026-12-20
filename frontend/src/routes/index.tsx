import { lazy, Suspense, useEffect, useState } from "react"
import { Routes, Route, Navigate, useLocation, useParams } from "react-router-dom"
import { useAuth } from "@/context/AuthContext"
import { isServerConfigured } from "@/lib/api"
import { DashboardPage } from "@/features/dashboard/DashboardPage"
import { CalendarPage } from "@/features/calendar/CalendarPage"
import { OnboardingPage } from "@/features/onboarding/OnboardingPage"
import { NotesPage } from "@/features/notes/NotesPage"
import { NoteDetailPage } from "@/features/notes/NoteDetailPage"
import { NoteEditorPage } from "@/features/notes/NoteEditorPage"
import { DocumentViewPage } from "@/features/knowledge-base/DocumentViewPage"
import { UploadPage } from "@/features/knowledge-base/UploadPage"
import { LearningAnalyticsPage } from "@/features/learning/LearningAnalyticsPage"
import { LearningReportPage } from "@/features/learning/LearningReportPage"
import { TargetedTrainingPage } from "@/features/learning/TargetedTrainingPage"
import { ProfilePage } from "@/features/profile/ProfilePage"
import { SettingsPage } from "@/features/settings/SettingsPage"
import { PromptsPage } from "@/features/settings/PromptsPage"
import { PluginsPage } from "@/features/settings/PluginsPage"
import { PluginMarketPage } from "@/features/settings/PluginMarketPage"
import { PluginPage } from "@/components/plugin/PluginPage"
import { ServerSetupPage } from "@/features/setup/ServerSetupPage"
import { LoginPage } from "@/features/auth/LoginPage"
import { RegisterPage } from "@/features/auth/RegisterPage"
import { LegalPage } from "@/features/legal/LegalPage"
import { AuthScaffold } from "@/components/layout/AuthScaffold"
import { PersistentAppShellLayout } from "@/components/layout/AppShell"
import { QuizDocDetailPage } from "@/features/quiz/QuizDocDetailPage"
import { QuizQuestionDetailPage } from "@/features/quiz/QuizQuestionDetailPage"
import { QuizQuestionListPage } from "@/features/quiz/QuizQuestionListPage"
import { QuizGroupDetailPage } from "@/features/quiz/QuizGroupDetailPage"
import { StudyPlanPage } from "@/features/quiz/StudyPlanPage"
import { StudyGraphPage } from "@/features/study/StudyGraphPage"
import { StudyHistoryPage } from "@/features/study/StudyHistoryPage"
import { StudyWorkspacePage } from "@/features/study/StudyWorkspacePage"
import { QuizPage } from "@/features/quiz/QuizPage"
import { QuestionGenDocPage } from "@/features/question-gen/QuestionGenDocPage"
import { CompanionReadPage } from "@/features/companion/CompanionReadPage"
import { DocParsePage } from "@/features/doc-parse/DocParsePage"
import { ExamPaperDetailPage, ExamPaperOverviewPage } from "@/features/exam-papers/ExamPaperPages"
import { DialogueFirstPage } from "@/features/dialogue/DialogueFirstPage"
import { LibraryHubPage } from "@/features/library/LibraryHubPage"
import { PracticeHubPage } from "@/features/practice/PracticeHubPage"
import { PointsPage } from "@/features/points/PointsPage"

const DevDesignSystemPage = import.meta.env.DEV
  ? lazy(() => import("@/features/dev-showcase/DesignSystemPage"))
  : null

function ExamPaperDetailPageRoute() {
  const { documentId = "" } = useParams()
  return <ExamPaperDetailPage documentId={documentId} />
}

function ExamPaperOverviewPageRoute() {
  const { documentId = "" } = useParams()
  return <ExamPaperOverviewPage documentId={documentId} />
}

function RequireServer({ children }: { children: React.ReactElement }) {
  const { checkServer, authPhase, server } = useAuth()
  const serverChecked = Boolean(server?.checked)
  const serverOk = Boolean(server?.ok)
  const [status, setStatus] = useState<"checking" | "ok" | "fail">(() => {
    if (serverChecked) return serverOk ? "ok" : "fail"
    return "checking"
  })

  useEffect(() => {
    if (serverChecked) return
    let cancelled = false
    checkServer().then((ok) => {
      if (cancelled) return
      setStatus(ok ? "ok" : "fail")
    })
    return () => {
      cancelled = true
    }
  }, [checkServer, serverChecked])

  if (!isServerConfigured()) return <Navigate to="/setup" replace />
  const effectiveStatus = serverChecked ? (serverOk ? "ok" : "fail") : status
  if (effectiveStatus === "fail") {
    return (
      <AuthScaffold layout="centered">
        <div className="text-center">
          <div className="text-body font-medium text-ink mb-4">无法连接服务器</div>
          <a href="/setup" onClick={(e) => { e.preventDefault(); window.location.href = "/setup" }} className="text-sea underline underline-offset-4">重新配置服务器地址</a>
        </div>
      </AuthScaffold>
    )
  }
  if (effectiveStatus === "checking" || authPhase === "unknown") {
    return (
      <AuthScaffold layout="centered">
        <div data-android-startup-pending className="text-center text-body text-ink-soft">正在检测服务器连接...</div>
      </AuthScaffold>
    )
  }
  if (authPhase === "need_setup" || authPhase === "need_login") {
    return <Navigate to="/login" replace />
  }
  return children
}

/**
 * 旧路径 `/quiz/study-plan/:planId` → `/study/chapter/:planId`。
 * 带参数，所以不能写成静态 <Navigate>，要把 planId 原样搬过去（别把老链接弄成 404）。
 */
function LegacyStudyPlanRedirect() {
  const { planId } = useParams<{ planId: string }>()
  return (
    <Navigate
      to={planId ? `/study/chapter/${encodeURIComponent(planId)}` : "/library"}
      replace
    />
  )
}

function LegacyHubRedirect({ to, defaultTab }: { to: string; defaultTab?: string }) {
  const { search } = useLocation()
  const incoming = new URLSearchParams(search)
  if (defaultTab && !incoming.has("tab")) incoming.set("tab", defaultTab)
  const nextSearch = incoming.toString()
  return <Navigate to={{ pathname: to, search: nextSearch ? `?${nextSearch}` : "" }} replace />
}

export function AppRoutes() {
  const { authPhase } = useAuth()

  return (
    <>
      {authPhase === "unknown" && (
        <div data-android-startup-pending aria-hidden="true" hidden />
      )}
      <Routes>
        {DevDesignSystemPage && (
          <Route
            path="/dev/design-system"
            element={
              <Suspense fallback={<div className="p-8 text-body text-ink-soft">加载设计系统活展板…</div>}>
                <DevDesignSystemPage />
              </Suspense>
            }
          />
        )}
        <Route path="/setup" element={<ServerSetupPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/terms" element={<LegalPage doc="terms" />} />
        <Route path="/privacy" element={<LegalPage doc="privacy" />} />
        <Route path="/onboarding" element={<RequireServer><OnboardingPage /></RequireServer>} />

        {/* 旧路径与别名重定向（置于持久壳层之外，避免重定向期间触发壳层切换动画） */}
        <Route path="/home" element={<Navigate to="/" replace />} />
        <Route path="/errors" element={<Navigate to="/practice?tab=errors" replace />} />
        <Route path="/chat" element={<LegacyHubRedirect to="/tina" />} />
        <Route path="/knowledge" element={<Navigate to="/library" replace />} />
        <Route path="/tasks" element={<LegacyHubRedirect to="/calendar" />} />
        <Route path="/achievements" element={<Navigate to="/analytics" replace />} />
        <Route path="/plans" element={<Navigate to="/" replace />} />
        <Route path="/settings/plugins" element={<Navigate to="/plugins" replace />} />
        <Route path="/study" element={<LegacyHubRedirect to="/library" defaultTab="studying" />} />
        <Route path="/study/practice" element={<LegacyHubRedirect to="/practice" />} />
        <Route path="/quiz" element={<LegacyHubRedirect to="/library" />} />
        <Route path="/quiz/practice" element={<Navigate to="/practice" replace />} />
        <Route path="/quiz/ongoing" element={<Navigate to="/practice" replace />} />
        <Route path="/quiz/study-plan/:planId" element={<LegacyStudyPlanRedirect />} />
        <Route path="/exam-papers" element={<Navigate to="/library?tab=papers" replace />} />
        <Route path="/question-gen" element={<Navigate to="/library" replace />} />
        <Route path="/companion" element={<Navigate to="/library" replace />} />
        <Route path="/settings/diagnostics" element={<Navigate to="/settings" replace />} />

        {/* 持久认证守卫与壳层：跨页面保持 Sidebar / Topbar / MobileTabBar / TinaCompanionRail 常驻不卸载 */}
        <Route element={<RequireServer><PersistentAppShellLayout /></RequireServer>}>
          {/* 02.05.02 方案 1 纯 2 字主路由：/ 今日、/library 资料、/practice 刷题、/notes 笔记、/analytics 学情 */}
          <Route path="/" element={<DashboardPage />} />
          <Route path="/library" element={<LibraryHubPage />} />
          <Route path="/practice" element={<PracticeHubPage />} />
          <Route path="/tina" element={<DialogueFirstPage />} />
          <Route path="/notes" element={<NotesPage />} />
          <Route path="/notes/new" element={<NoteEditorPage />} />
          <Route path="/notes/:noteId/edit" element={<NoteEditorPage />} />
          <Route path="/notes/:noteId" element={<NoteDetailPage />} />
          <Route path="/knowledge/doc/:docId" element={<DocumentViewPage />} />
          <Route path="/knowledge/upload" element={<UploadPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/analytics" element={<LearningAnalyticsPage />} />
          <Route path="/analytics/report" element={<LearningReportPage />} />
          <Route path="/analytics/report/:reportId" element={<LearningReportPage />} />
          <Route path="/training/targeted/*" element={<TargetedTrainingPage />} />
          <Route path="/profile" element={<ProfilePage />} />
          <Route path="/points" element={<PointsPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/settings/prompts/:category?/:name?" element={<PromptsPage />} />
          {/* 插件是独立一级页面 */}
          <Route path="/plugins" element={<PluginsPage />} />
          <Route path="/plugins/market" element={<PluginMarketPage />} />
          {/* C2 插件页面（P3）：/plugins/:pluginId/page 取第一个页面，兼容省略 pageName */}
          <Route path="/plugins/:pluginId/page" element={<PluginPage />} />
          <Route path="/plugins/:pluginId/page/:pageName" element={<PluginPage />} />
          {/* ─── 学习：学习首页 / 章节关卡 / 刷题记录 ─── */}
          <Route path="/study/graph" element={<StudyGraphPage />} />
          <Route path="/study/workspace/:docId" element={<StudyWorkspacePage />} />
          <Route path="/study/chapter/:planId" element={<StudyPlanPage />} />
          <Route path="/study/history/:planId" element={<StudyHistoryPage />} />
          <Route path="/quiz/group/:groupId" element={<QuizGroupDetailPage />} />
          <Route path="/quiz/doc/:docId" element={<QuizDocDetailPage />} />
          <Route path="/quiz/doc/:docId/questions" element={<QuizQuestionListPage />} />
          <Route path="/quiz/question/:questionId" element={<QuizQuestionDetailPage />} />
          <Route path="/quiz/session" element={<QuizPage />} />
          <Route path="/exam-papers/:documentId" element={<ExamPaperOverviewPageRoute />} />
          <Route path="/exam-papers/:documentId/paper" element={<ExamPaperDetailPageRoute />} />
          <Route path="/question-gen/doc/:documentId" element={<QuestionGenDocPage />} />
          <Route path="/companion/doc/:docId" element={<CompanionReadPage />} />
          <Route path="/doc-parse" element={<DocParsePage />} />
        </Route>

        <Route path="*" element={<Navigate to={isServerConfigured() ? "/" : "/setup"} replace />} />
      </Routes>
    </>
  )
}
