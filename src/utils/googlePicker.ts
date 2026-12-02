import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';
import { DriveFolderSelection } from '../types';

declare global {
  interface Window {
    gapi?: any;
    google?: any;
  }
}

const DRIVE_FILE_SCOPE = 'https://www.googleapis.com/auth/drive.file';
const SHEETS_SCOPE = 'https://www.googleapis.com/auth/spreadsheets';
const PICKER_LOAD_TIMEOUT_MS = 20000;

let gapiLoadPromise: Promise<void> | null = null;

function loadGapiScript(): Promise<void> {
  if (window.gapi && window.google?.picker) {
    return Promise.resolve();
  }
  if (gapiLoadPromise) return gapiLoadPromise;

  gapiLoadPromise = new Promise<void>((resolve, reject) => {
    const onScriptReady = () => {
      if (!window.gapi) {
        gapiLoadPromise = null;
        reject(new Error('Biblioteca Google API (gapi) não carregada.'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => {
          gapiLoadPromise = null;
          reject(new Error('Falha ao carregar módulo Google Picker.'));
        },
      });
    };

    const existingScript = document.querySelector<HTMLScriptElement>(
      'script[src="https://apis.google.com/js/api.js"]'
    );
    if (existingScript) {
      if (window.gapi) {
        onScriptReady();
      } else {
        existingScript.addEventListener('load', onScriptReady, { once: true });
        existingScript.addEventListener(
          'error',
          () => {
            gapiLoadPromise = null;
            reject(new Error('Erro ao carregar script https://apis.google.com/js/api.js'));
          },
          { once: true }
        );
      }
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://apis.google.com/js/api.js';
    script.async = true;
    script.defer = true;
    script.onload = onScriptReady;
    script.onerror = () => {
      gapiLoadPromise = null;
      reject(new Error('Não foi possível carregar https://apis.google.com/js/api.js'));
    };
    document.head.appendChild(script);
  });

  return gapiLoadPromise;
}

async function hasValidDriveFileToken(accessToken: string): Promise<boolean> {
  if (!accessToken) return false;
  try {
    const res = await fetch(
      `https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=${encodeURIComponent(accessToken)}`
    );
    if (!res.ok) return false;
    const info = await res.json();
    const expiresIn = Number(info?.expires_in ?? 0);
    const scopes = typeof info?.scope === 'string' ? info.scope.split(/\s+/) : [];
    return Number.isFinite(expiresIn) && expiresIn > 0 && scopes.includes(DRIVE_FILE_SCOPE);
  } catch {
    return false;
  }
}

async function reauthenticateWithConsent(): Promise<string> {
  const auth = getAuth();
  const consentProvider = new GoogleAuthProvider();
  consentProvider.addScope(SHEETS_SCOPE);
  consentProvider.addScope(DRIVE_FILE_SCOPE);
  consentProvider.setCustomParameters({ prompt: 'consent' });

  const result = await signInWithPopup(auth, consentProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error('Não foi possível obter um novo token com permissão do Google Drive.');
  }
  return credential.accessToken;
}

export interface DrivePickerResult {
  folder: DriveFolderSelection | null;
  accessToken: string;
}

export async function openDriveFolderPicker(
  accessToken: string
): Promise<DrivePickerResult> {
  const pickerApiKey = (import.meta.env.VITE_GOOGLE_PICKER_API_KEY || '').trim();
  if (!pickerApiKey) {
    throw new Error('Chave do Picker não configurada');
  }

  let validToken = accessToken;
  const tokenIsValid = await hasValidDriveFileToken(validToken);
  if (!tokenIsValid) {
    validToken = await reauthenticateWithConsent();
    const refreshedValid = await hasValidDriveFileToken(validToken);
    if (!refreshedValid) {
      throw new Error(
        'O token Google não possui a permissão necessária (drive.file). Autorize o acesso ao Drive na tela de login.'
      );
    }
  }

  await loadGapiScript();

  if (!window.google?.picker) {
    throw new Error('Google Picker API indisponível no navegador.');
  }

  const googlePicker = window.google.picker;
  const pickerOrigin =
    window.location.ancestorOrigins && window.location.ancestorOrigins.length > 0
      ? window.location.ancestorOrigins[window.location.ancestorOrigins.length - 1]
      : window.location.origin;

  // Visão 1: Pastas do Meu Drive
  const myDriveFoldersView = new googlePicker.DocsView(googlePicker.ViewId.FOLDERS)
    .setSelectFolderEnabled(true)
    .setIncludeFolders(true)
    .setMimeTypes('application/vnd.google-apps.folder');

  // Visão 2: Pastas de Drives compartilhados
  const sharedDrivesView = new googlePicker.DocsView(googlePicker.ViewId.FOLDERS)
    .setSelectFolderEnabled(true)
    .setIncludeFolders(true)
    .setMimeTypes('application/vnd.google-apps.folder')
    .setEnableDrives(true);

  return new Promise<DrivePickerResult>((resolve, reject) => {
    let settled = false;
    let hasLoaded = false;
    let pickerInstance: any = null;

    const loadTimeout = window.setTimeout(() => {
      if (settled || hasLoaded) return;
      settled = true;
      try {
        pickerInstance?.setVisible(false);
      } catch {
        // ignora erro ao fechar picker
      }
      reject(
        new Error(
          'O seletor do Drive não abriu. Se estiver na prévia do AI Studio, abra o app em uma aba própria.'
        )
      );
    }, PICKER_LOAD_TIMEOUT_MS);

    try {
      const builder = new googlePicker.PickerBuilder()
        .addView(myDriveFoldersView)
        .addView(sharedDrivesView)
        .enableFeature(googlePicker.Feature.SUPPORT_DRIVES)
        .setOAuthToken(validToken)
        .setDeveloperKey(pickerApiKey)
        .setAppId(firebaseConfig.messagingSenderId)
        .setOrigin(pickerOrigin)
        .setTitle('Escolher pasta no Google Drive')
        .setCallback((data: any) => {
          if (settled) return;

          const action = data?.action;
          if (action === googlePicker.Action.LOADED) {
            hasLoaded = true;
            window.clearTimeout(loadTimeout);
            return;
          }

          if (action === googlePicker.Action.PICKED) {
            settled = true;
            window.clearTimeout(loadTimeout);
            const doc = data.docs?.[0];
            resolve({
              folder: doc?.id ? { id: doc.id, name: doc.name || 'Pasta selecionada' } : null,
              accessToken: validToken,
            });
            return;
          }

          if (action === googlePicker.Action.CANCEL) {
            settled = true;
            window.clearTimeout(loadTimeout);
            resolve({ folder: null, accessToken: validToken });
            return;
          }

          // Action.ERROR ou qualquer outra ação inesperada
          settled = true;
          window.clearTimeout(loadTimeout);
          console.error(data);
          reject(new Error(`O Google Picker retornou erro: ${JSON.stringify(data)}`));
        });

      pickerInstance = builder.build();
      pickerInstance.setVisible(true);
    } catch (err) {
      window.clearTimeout(loadTimeout);
      if (!settled) {
        settled = true;
        reject(err);
      }
    }
  });
}
