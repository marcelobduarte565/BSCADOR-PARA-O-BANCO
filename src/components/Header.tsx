import React from 'react';
import { Globe, Image as ImageIcon, CheckCircle2, LogOut } from 'lucide-react';
import { User } from 'firebase/auth';
import { GoogleSignInButton } from './GoogleSignInButton';

interface HeaderProps {
  onSelectPreset: (url: string) => void;
  activeUrl: string;
  googleUser: User | null;
  needsAuth: boolean;
  isLoggingIn: boolean;
  onGoogleLogin: () => void;
  onGoogleLogout: () => void;
}

export const PRESETS = [
  {
    name: 'IBGE Educa (Educacação)',
    url: 'https://educa.ibge.gov.br/',
    desc: 'Portal IBGE para crianças, jovens e professores',
    badge: 'Sugerido pelo Usuário',
  },
  {
    name: 'IBGE Notícias',
    url: 'https://agenciadenoticias.ibge.gov.br/',
    desc: 'Agência de Notícias Oficial do IBGE',
    badge: 'Oficial',
  },
  {
    name: 'Portal Brasil (Gov.br)',
    url: 'https://www.gov.br/pt-br',
    desc: 'Portal de Serviços e Notícias do Governo Federal',
    badge: 'Governo',
  },
];

export const Header: React.FC<HeaderProps> = ({
  onSelectPreset,
  activeUrl,
  googleUser,
  needsAuth,
  isLoggingIn,
  onGoogleLogin,
  onGoogleLogout,
}) => {
  return (
    <header className="min-h-14 bg-indigo-900 text-white flex items-center justify-between px-4 sm:px-6 shadow-md z-30 sticky top-0">
      <div className="max-w-7xl w-full mx-auto flex flex-col md:flex-row md:items-center justify-between gap-2 py-2">
        
        {/* Brand Logo & Title */}
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 bg-indigo-400 rounded-lg flex items-center justify-center text-white shadow-sm">
            <ImageIcon className="w-4 h-4" />
          </div>
          <div className="flex items-center gap-2">
            <h1 className="text-white font-bold tracking-tight text-base sm:text-lg">
              SiteCrawler<span className="text-indigo-300 font-light">IMG</span>
            </h1>
            <span className="bg-indigo-800 text-indigo-200 text-[10px] font-bold px-2 py-0.5 rounded border border-indigo-700">
              High Density
            </span>
          </div>
        </div>

        {/* Preset Buttons & Google Auth */}
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-[11px] font-medium text-indigo-200 flex items-center gap-1">
            <Globe className="w-3.5 h-3.5 text-indigo-300" />
            Alvo:
          </span>
          {PRESETS.map((preset) => {
            const isActive = activeUrl.trim().toLowerCase() === preset.url.toLowerCase();
            return (
              <button
                key={preset.url}
                onClick={() => onSelectPreset(preset.url)}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs font-semibold transition-colors ${
                  isActive
                    ? 'bg-emerald-500 text-white shadow-sm'
                    : 'bg-indigo-800 hover:bg-indigo-700 text-indigo-100 border border-indigo-700'
                }`}
                title={preset.desc}
              >
                {isActive && <CheckCircle2 className="w-3 h-3 text-white" />}
                <span>{preset.name}</span>
              </button>
            );
          })}

          <div className="h-5 w-px bg-indigo-700 mx-1 hidden sm:block" />

          {!needsAuth && googleUser ? (
            <div className="flex items-center gap-2 bg-indigo-800/90 border border-indigo-700 rounded-md px-2.5 py-1">
              <span className="text-[11px] font-medium text-indigo-100 max-w-[160px] truncate" title={googleUser.email || ''}>
                {googleUser.email || googleUser.displayName || 'Conta Google'}
              </span>
              <button
                type="button"
                onClick={onGoogleLogout}
                className="text-indigo-200 hover:text-white transition-colors p-0.5"
                title="Desconectar conta Google"
              >
                <LogOut className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <GoogleSignInButton
              onClick={onGoogleLogin}
              disabled={isLoggingIn}
              label={isLoggingIn ? 'Conectando...' : 'Entrar com Google'}
              className="!h-8 !text-xs"
            />
          )}
        </div>

      </div>
    </header>
  );
};
