import { Navigate, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '@installment/web-kit';
import { CHANGE_PASSWORD_PATH } from '../pages/change-password';
import { TWO_STEP_PATH } from '../pages/two-step';

/**
 * Signed-in pages. Someone on a temporary password is held on the
 * change-password page: the API would refuse everything else anyway, and a
 * console full of "missing permission" errors explains nothing. Likewise
 * someone who must set up two-step sign-in, on its page — the password first,
 * since that is the order the API asks for them.
 */
export function ProtectedRoute() {
  const { isAuthenticated, session } = useAuth();
  const { pathname } = useLocation();
  if (!isAuthenticated) return <Navigate to="/login" replace />;
  if (session?.mustChangePassword && pathname !== CHANGE_PASSWORD_PATH) {
    return <Navigate to={CHANGE_PASSWORD_PATH} replace />;
  }
  if (session?.mustEnrollTotp && !session.mustChangePassword && pathname !== TWO_STEP_PATH) {
    return <Navigate to={TWO_STEP_PATH} replace />;
  }
  return <Outlet />;
}
