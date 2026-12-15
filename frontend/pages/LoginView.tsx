import React from 'react';
import { Film } from 'lucide-react';

interface LoginViewProps {
  onSignIn: () => void;
  isLoading: boolean;
  error?: string | null;
}

export const LoginView: React.FC<LoginViewProps> = ({ onSignIn, isLoading, error }) => {
  return (
    <div className="min-h-screen bg-black text-white flex items-center justify-center p-6 selection:bg-white selection:text-black">
      <div className="w-full max-w-xs flex flex-col items-center text-center gap-6">
        <div className="flex flex-col items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-neutral-950 border border-neutral-800 flex items-center justify-center text-white">
            <Film className="w-5 h-5" />
          </div>
          <h1 className="text-xl font-semibold tracking-tight text-white">FUNDOS</h1>
        </div>

        {error && (
          <div className="w-full px-3.5 py-2.5 rounded-lg bg-neutral-900 border border-neutral-700 text-neutral-300 text-xs text-left">
            {error}
          </div>
        )}

        <button
          type="button"
          onClick={onSignIn}
          disabled={isLoading}
          className="cursor-pointer w-full py-3 px-4 rounded-xl bg-white hover:bg-neutral-200 text-black font-medium text-sm flex items-center justify-center gap-2.5 transition-colors disabled:opacity-60 disabled:pointer-events-none"
        >
          {isLoading ? (
            <>
              <div className="w-4 h-4 border-2 border-neutral-400 border-t-black rounded-full animate-spin" />
              <span>Conectando...</span>
            </>
          ) : (
            <>
              <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                <path
                  fill="currentColor"
                  d="M21.35 11.1h-9.17v2.73h6.51c-.33 3.81-3.5 5.44-6.5 5.44C8.36 19.27 5 16.25 5 12c0-4.1 3.2-7.27 7.2-7.27c3.09 0 4.9 1.97 4.9 1.97L19 4.72S16.56 2 12.1 2C6.42 2 2.03 6.8 2.03 12c0 5.05 4.13 10 10.22 10c5.35 0 9.25-3.67 9.25-9.09c0-1.15-.15-1.81-.15-1.81Z"
                />
              </svg>
              <span>Entrar com Google</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
};
