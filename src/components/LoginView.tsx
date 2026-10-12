import React from 'react';
import { Film, Monitor, Layers, Sparkles, FolderTree, ShieldCheck } from 'lucide-react';
import { getSessionExpiredReason } from '../services/auth';

interface LoginViewProps {
  onSignIn: () => void;
  isLoading: boolean;
  error?: string | null;
}

export const LoginView: React.FC<LoginViewProps> = ({ onSignIn, isLoading, error }) => {
  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100 flex flex-col justify-between selection:bg-blue-600 selection:text-white">
      {/* Subtle background glow */}
      <div className="fixed inset-0 pointer-events-none overflow-hidden">
        <div className="absolute -top-40 left-1/2 -translate-x-1/2 w-[700px] h-[400px] bg-gradient-to-b from-blue-600/15 via-indigo-600/10 to-transparent blur-3xl opacity-60" />
      </div>

      {/* Top Navbar */}
      <header className="relative z-10 border-b border-zinc-800/80 px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-blue-500 to-indigo-600 flex items-center justify-center shadow-lg shadow-blue-500/20 text-white">
            <Film className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base font-semibold tracking-tight text-white flex items-center gap-2">
              FUNDOS <span className="text-xs px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300 font-mono font-normal">Drive Gallery</span>
            </h1>
            <p className="text-xs text-zinc-400">Galeria oficial de vídeos & backgrounds</p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs text-zinc-400 font-medium">
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          API Oficial Google Drive
        </div>
      </header>

      {/* Main Content */}
      <main className="relative z-10 flex-1 flex flex-col items-center justify-center px-4 py-12 max-w-4xl mx-auto text-center">
        {/* Badge */}
        <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-zinc-900 border border-zinc-800 text-xs text-zinc-300 mb-6 shadow-sm">
          <Sparkles className="w-3.5 h-3.5 text-blue-400" />
          Varredura inteligente de todas as subpastas da pasta FUNDOS
        </div>

        <h2 className="text-4xl md:text-5xl lg:text-6xl font-bold tracking-tight text-white mb-6 leading-tight">
          Sua biblioteca de <span className="bg-gradient-to-r from-blue-400 via-indigo-300 to-sky-300 bg-clip-text text-transparent">Fundos em Vídeo</span> em um só lugar.
        </h2>

        {/* Session expired banner if silent refresh failed */}
        {getSessionExpiredReason() && (
          <div className="mb-6 px-4 py-3 rounded-xl bg-amber-950/70 border border-amber-500/70 text-amber-200 text-sm max-w-md w-full text-left flex items-start gap-3 shadow-lg">
            <span className="text-lg leading-none mt-0.5">⚠️</span>
            <div>
              <p className="font-semibold text-amber-100">Sessão Expirada</p>
              <p className="text-xs text-amber-200/90 mt-0.5">{getSessionExpiredReason()}</p>
            </div>
          </div>
        )}

        {/* Error message if any */}
        {error && (
          <div className="mb-6 px-4 py-3 rounded-xl bg-red-950/60 border border-red-800/80 text-red-300 text-sm max-w-md w-full text-left">
            <p className="font-semibold mb-1">Aviso de conexão:</p>
            <p>{error}</p>
          </div>
        )}

        {/* Official Google Sign In Button */}
        <div className="flex flex-col items-center gap-4">
          <button
            onClick={onSignIn}
            disabled={isLoading}
            className={`cursor-pointer inline-flex items-center gap-3 px-6 py-3.5 rounded-xl bg-white hover:bg-zinc-100 active:scale-[0.98] text-zinc-900 font-medium text-sm transition-all shadow-xl shadow-black/40 hover:shadow-blue-500/10 border border-zinc-200 ${
              isLoading ? 'opacity-70 pointer-events-none' : ''
            }`}
          >
            {isLoading ? (
              <>
                <div className="w-5 h-5 border-2 border-zinc-900/30 border-t-zinc-900 rounded-full animate-spin" />
                <span>Conectando com segurança...</span>
              </>
            ) : (
              <>
                <svg className="w-5 h-5" viewBox="0 0 48 48">
                  <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                  <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                  <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                  <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                </svg>
                <span>Fazer login com Google</span>
              </>
            )}
          </button>

          <div className="flex items-center gap-2 text-xs text-zinc-500">
            <ShieldCheck className="w-4 h-4 text-emerald-500" />
            <span>Acesso somente leitura (read-only) às suas pastas do Google Drive</span>
          </div>
        </div>

        {/* Feature Grid */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-16 w-full text-left">
          <div className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800/80 backdrop-blur-sm">
            <div className="w-9 h-9 rounded-lg bg-blue-500/10 text-blue-400 flex items-center justify-center mb-3">
              <FolderTree className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-semibold text-zinc-100 mb-1">Varredura Completa</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Localiza a pasta FUNDOS e percorre todas as subpastas recursivamente, agregando todos os arquivos de vídeo.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800/80 backdrop-blur-sm">
            <div className="w-9 h-9 rounded-lg bg-indigo-500/10 text-indigo-400 flex items-center justify-center mb-3">
              <Monitor className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-semibold text-zinc-100 mb-1">Filtros de Formato</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Distingue formatos Ultrawide (21:9), resoluções 4K UHD, 1080p, 720p e verticais para você achar o fundo perfeito.
            </p>
          </div>

          <div className="p-5 rounded-2xl bg-zinc-900/60 border border-zinc-800/80 backdrop-blur-sm">
            <div className="w-9 h-9 rounded-lg bg-emerald-500/10 text-emerald-400 flex items-center justify-center mb-3">
              <Layers className="w-5 h-5" />
            </div>
            <h3 className="text-sm font-semibold text-zinc-100 mb-1">Player Minimalista</h3>
            <p className="text-xs text-zinc-400 leading-relaxed">
              Assista, reproduza em loop contínuo, controle a velocidade e baixe diretamente com um clique.
            </p>
          </div>
        </div>
      </main>

      {/* Footer */}
      <footer className="relative z-10 border-t border-zinc-800/80 py-4 px-6 text-center text-xs text-zinc-500">
        Google Drive™ é uma marca registrada da Google LLC. Conexão oficial via Google Drive API v3.
      </footer>
    </div>
  );
};
