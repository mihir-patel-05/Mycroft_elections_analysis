import { useState, useEffect, useCallback } from 'react';
import { adminAPI } from './lib/api';
import Dashboard from './pages/Dashboard';
import PasswordGate from './components/PasswordGate';

function App() {
  const [isAuthenticated, setIsAuthenticated] = useState(false);
  const [isLoading, setIsLoading] = useState(true);
  const [checkFailed, setCheckFailed] = useState(false);
  const [signOutFailed, setSignOutFailed] = useState(false);

  /** Whether the stored token still works. A 401 clears it; any other failure keeps it, because the session is still open. */
  const checkSession = useCallback(() => {
    setCheckFailed(false);
    if (!adminAPI.getAdminKey()) {
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    adminAPI.getStats()
      .then(() => setIsAuthenticated(true))
      .catch(() => setCheckFailed(adminAPI.getAdminKey() !== null))
      .finally(() => setIsLoading(false));
  }, []);

  useEffect(() => {
    // A session lasts 24 hours, or 1 hour without use; when it ends, the next request brings the sign-in page back.
    adminAPI.onSessionExpired = () => setIsAuthenticated(false);
    checkSession();
  }, [checkSession]);

  const handleLogin = async (username: string, password: string): Promise<{ success: boolean; error?: string }> => {
    const result = await adminAPI.verifyPassword(username, password);
    if (result.success) {
      setSignOutFailed(false);
      setIsAuthenticated(true);
    }
    return result;
  };

  const handleLogout = async () => {
    setSignOutFailed(false);
    try {
      await adminAPI.logout();
      setIsAuthenticated(false);
      setCheckFailed(false);
    } catch {
      setSignOutFailed(true);
    }
  };

  if (isLoading) {
    return (
      <div className="min-h-screen bg-slate-900 flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-blue-500"></div>
      </div>
    );
  }

  const signOutWarning = signOutFailed && (
    <div role="alert" className="bg-red-600 text-white px-4 py-3 flex flex-wrap items-center justify-center gap-4 text-sm">
      <span>You are still signed in: the server did not confirm the sign-out.</span>
      <button onClick={() => void handleLogout()} className="underline font-medium">Try again</button>
    </div>
  );

  if (checkFailed) {
    return (
      <div className="min-h-screen bg-slate-900">
        {signOutWarning}
        <div className="flex flex-col items-center gap-4 pt-32 px-4 text-center text-slate-300">
          <p role="alert">Your session could not be checked because the server did not answer. You are still signed in.</p>
          <div className="flex gap-3">
            <button onClick={checkSession} className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-lg">Try again</button>
            <button onClick={() => void handleLogout()} className="px-4 py-2 bg-slate-700 hover:bg-slate-600 text-white rounded-lg">Sign out</button>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <PasswordGate onLogin={handleLogin} />;
  }

  return (
    <>
      {signOutWarning}
      <Dashboard onLogout={() => void handleLogout()} />
    </>
  );
}

export default App;

