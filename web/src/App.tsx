import { Navigate, Route, Routes } from 'react-router'

import { AdminRoute } from '@/components/auth/AdminRoute'
import { GuestRoute } from '@/components/auth/GuestRoute'
import { ProtectedRoute } from '@/components/auth/ProtectedRoute'
import { TournamentManagerRoute } from '@/components/auth/TournamentManagerRoute'
import { SourceWriteGuard, TournamentSourceLayout } from '@/components/external/TournamentSourceLayout'
import { AppShell } from '@/components/layout/AppShell'
import { GOOGLE_CALLBACK_PATH, GOOGLE_SHARED_CALLBACK_PATH } from '@/lib/auth/google-flow'
import AccessibilityPage from '@/pages/AccessibilityPage'
import BracketPredictionPage from '@/pages/BracketPredictionPage'
import AccountPage from '@/pages/AccountPage'
import EnrollEmailPage from '@/pages/EnrollEmailPage'
import ExternalImportPage from '@/pages/ExternalImportPage'
import ExternalImportsPage from '@/pages/ExternalImportsPage'
import ForgotPasswordPage from '@/pages/ForgotPasswordPage'
import GameDetailsPage from '@/pages/GameDetailsPage'
import GameEditorPage from '@/pages/GameEditorPage'
import GameTransferPage from '@/pages/GameTransferPage'
import GamesPage from '@/pages/GamesPage'
import GoogleCallbackPage from '@/pages/GoogleCallbackPage'
import GroupDetailsPage from '@/pages/GroupDetailsPage'
import GroupsPage from '@/pages/GroupsPage'
import HomePage from '@/pages/HomePage'
import LeaderboardPage from '@/pages/LeaderboardPage'
import LiveDashboardPage from '@/pages/LiveDashboardPage'
import LoginPage from '@/pages/LoginPage'
import InvitationPage from '@/pages/InvitationPage'
import InvitationsPage from '@/pages/InvitationsPage'
import MatchDetailsPage from '@/pages/MatchDetailsPage'
import MatchEditorPage from '@/pages/MatchEditorPage'
import MatchGamePage from '@/pages/MatchGamePage'
import MyPredictionsPage from '@/pages/MyPredictionsPage'
import NotFoundPage from '@/pages/NotFoundPage'
import PickemPage from '@/pages/PickemPage'
import PublicTournamentPage from '@/pages/PublicTournamentPage'
import PublicTournamentsPage from '@/pages/PublicTournamentsPage'
import RegisterPage from '@/pages/RegisterPage'
import ResetPasswordPage from '@/pages/ResetPasswordPage'
import RewardsPage from '@/pages/RewardsPage'
import SecondFactorPage from '@/pages/SecondFactorPage'
import StatEditorPage from '@/pages/StatEditorPage'
import StatTransferPage from '@/pages/StatTransferPage'
import StatsPage from '@/pages/StatsPage'
import StepBracketPage from '@/pages/StepBracketPage'
import StepDetailsPage from '@/pages/StepDetailsPage'
import StepEditorPage from '@/pages/StepEditorPage'
import TeamDetailsPage from '@/pages/TeamDetailsPage'
import TeamEditorPage from '@/pages/TeamEditorPage'
import TeamTransferPage from '@/pages/TeamTransferPage'
import TeamsPage from '@/pages/TeamsPage'
import TournamentTeamCopyPage from '@/pages/TournamentTeamCopyPage'
import TournamentTeamDetailsPage from '@/pages/TournamentTeamDetailsPage'
import TournamentTeamEditorPage from '@/pages/TournamentTeamEditorPage'
import TournamentTeamsPage from '@/pages/TournamentTeamsPage'
import TournamentDetailsPage from '@/pages/TournamentDetailsPage'
import TournamentEditorPage from '@/pages/TournamentEditorPage'
import TournamentLeaderboardPage from '@/pages/TournamentLeaderboardPage'
import TournamentTransferPage from '@/pages/TournamentTransferPage'
import TournamentTemplatesPage from '@/pages/TournamentTemplatesPage'
import TournamentsPage from '@/pages/TournamentsPage'
import VerifyEmailPage from '@/pages/VerifyEmailPage'

export default function App() {
  return (
    <Routes>
      <Route element={<AppShell />}>
        <Route path="/" element={<Navigate to="/app" replace />} />
        <Route path="/accessibility" element={<AccessibilityPage />} />
        {/* Liens reçus par e-mail : accessibles connecté ou non (pas de GuestRoute). */}
        <Route path="/verify-email" element={<VerifyEmailPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />
        {/* Retour de Google : connexion (visiteur) ou liaison (connecté). */}
        <Route path={GOOGLE_CALLBACK_PATH} element={<GoogleCallbackPage />} />
        <Route path={GOOGLE_SHARED_CALLBACK_PATH} element={<GoogleCallbackPage />} />
        <Route path="/invite/:token" element={<InvitationPage />} />
        <Route path="/invitations/:id" element={<InvitationPage />} />
        {/* Pages publiques : lecture seule, sans connexion ; le serveur masque les tournois sur invitation. */}
        <Route path="/public/tournaments" element={<PublicTournamentsPage />} />
        <Route path="/public/tournaments/:id" element={<PublicTournamentPage />} />
        <Route element={<GuestRoute />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/second-factor" element={<SecondFactorPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/forgot-password" element={<ForgotPasswordPage />} />
          <Route path="/enroll-email" element={<EnrollEmailPage />} />
        </Route>
        <Route element={<ProtectedRoute />}>
          <Route path="/app" element={<HomePage />} />
          <Route path="/account" element={<AccountPage />} />
          <Route path="/invitations" element={<InvitationsPage />} />
          {/* Pronostics, Pick'em et classements des spectateurs : tout compte connecté. */}
          <Route path="/predictions" element={<MyPredictionsPage />} />
          <Route path="/leaderboard" element={<LeaderboardPage />} />
          {/* Tableau de bord en direct d'un tournoi, à projeter en plein écran (?tournament=). */}
          <Route path="/live" element={<LiveDashboardPage />} />
          {/* Groupes privés (membres seulement), récompenses et historique des points. */}
          <Route path="/groups" element={<GroupsPage />} />
          <Route path="/groups/:id" element={<GroupDetailsPage />} />
          <Route path="/rewards" element={<RewardsPage />} />
          <Route path="/tournaments/:tournamentId/pickem" element={<PickemPage />} />
          <Route path="/tournaments/:tournamentId/leaderboard" element={<TournamentLeaderboardPage />} />
          <Route path="/games" element={<GamesPage />} />
          <Route element={<AdminRoute allowUser />}>
            <Route path="/tournaments/new" element={<TournamentEditorPage />} />
          </Route>
          <Route element={<AdminRoute />}>
            <Route path="/games/new" element={<GameEditorPage />} />
            <Route path="/games/transfer" element={<GameTransferPage />} />
            <Route path="/games/:id/edit" element={<GameEditorPage />} />
            <Route path="/stats/new" element={<StatEditorPage />} />
            <Route path="/stats/transfer" element={<StatTransferPage />} />
            <Route path="/stats/:id/edit" element={<StatEditorPage />} />
            <Route path="/teams/transfer" element={<TeamTransferPage />} />
            <Route path="/tournaments/transfer" element={<TournamentTransferPage />} />
            <Route path="/tournaments/external-import" element={<ExternalImportPage />} />
            <Route path="/tournaments/external-imports" element={<ExternalImportsPage />} />
            <Route path="/tournament-templates" element={<TournamentTemplatesPage />} />
          </Route>
          <Route path="/games/:id" element={<GameDetailsPage />} />
          <Route path="/stats" element={<StatsPage />} />
          {/* Équipes globales : création ouverte à tout compte, gestion réservée au propriétaire. */}
          <Route path="/teams" element={<TeamsPage />} />
          <Route path="/teams/new" element={<TeamEditorPage />} />
          <Route path="/teams/:id" element={<TeamDetailsPage />} />
          <Route path="/teams/:id/edit" element={<TeamEditorPage />} />
          {/* Tournois : consultation et inscription ouvertes à tout compte connecté. */}
          <Route path="/tournaments" element={<TournamentsPage />} />
          {/* Pages d'un tournoi, local ou importé d'une source externe (bandeau, lecture seule). */}
          <Route element={<TournamentSourceLayout />}>
            <Route path="/tournaments/:id" element={<TournamentDetailsPage />} />
            {/* Équipes de tournoi : l'UUID du tournoi vient de l'URL. */}
            <Route path="/tournaments/:tournamentId/steps/:stepId" element={<StepDetailsPage />} />
            <Route path="/tournaments/:tournamentId/steps/:stepId/bracket" element={<StepBracketPage />} />
            <Route path="/tournaments/:tournamentId/steps/:stepId/bracket-prediction" element={<BracketPredictionPage />} />
            <Route path="/tournaments/:tournamentId/steps/:stepId/matches/:matchId" element={<MatchDetailsPage />} />
            <Route path="/tournaments/:tournamentId/steps/:stepId/matches/:matchId/games/:number" element={<MatchGamePage />} />
            <Route path="/tournaments/:tournamentId/teams" element={<TournamentTeamsPage />} />
            {/* Écrans d'écriture : fermés quand la source gère le tournoi. */}
            <Route element={<SourceWriteGuard />}>
              <Route path="/tournaments/:tournamentId/teams/new" element={<TournamentTeamEditorPage />} />
              <Route path="/tournaments/:tournamentId/teams/copy" element={<TournamentTeamCopyPage />} />
              {/* Gestion d'un tournoi : organisateurs du tournoi (droits fournis par le serveur). */}
              <Route element={<TournamentManagerRoute />}>
                <Route path="/tournaments/:id/edit" element={<TournamentEditorPage />} />
                <Route path="/tournaments/:tournamentId/steps/new" element={<StepEditorPage />} />
                <Route path="/tournaments/:tournamentId/steps/:stepId/edit" element={<StepEditorPage />} />
                <Route path="/tournaments/:tournamentId/steps/:stepId/matches/new" element={<MatchEditorPage />} />
                <Route path="/tournaments/:tournamentId/steps/:stepId/matches/:matchId/edit" element={<MatchEditorPage />} />
              </Route>
            </Route>
          </Route>
          <Route path="/tournament-teams/:id" element={<TournamentTeamDetailsPage />} />
          <Route path="/tournament-teams/:id/edit" element={<TournamentTeamEditorPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Route>
    </Routes>
  )
}
