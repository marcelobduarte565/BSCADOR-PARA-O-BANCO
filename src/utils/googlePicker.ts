import firebaseConfig from '../../firebase-applet-config.json';
import { DriveFolderSelection } from '../types';

declare global {
  interface Window {
    gapi?: any;
    google?: any;
  }
}

let gapiLoadPromise: Promise<void> | null = null;

function loadGapiScript(): Promise<void> {
  if (window.gapi && window.google?.picker) {
    return Promise.resolve();
  }
  if (gapiLoadPromise) return gapiLoadPromise;

  gapiLoadPromise = new Promise<void>((resolve, reject) => {
    const onScriptReady = () => {
      if (!window.gapi) {
        reject(new Error('Biblioteca Google API (gapi) não carregada.'));
        return;
      }
      window.gapi.load('picker', {
        callback: () => resolve(),
        onerror: () => reject(new Error('Falha ao carregar módulo Google Picker.')),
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
          () => reject(new Error('Erro ao carregar script https://apis.google.com/js/api.js')),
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

export async function openDriveFolderPicker(
  accessToken: string
): Promise<DriveFolderSelection | null> {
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

  return new Promise<DriveFolderSelection | null>((resolve) => {
    const builder = new googlePicker.PickerBuilder()
      .addView(myDriveFoldersView)
      .addView(sharedDrivesView)
      .enableFeature(googlePicker.Feature.SUPPORT_DRIVES)
      .setOAuthToken(accessToken)
      .setAppId(firebaseConfig.messagingSenderId)
      .setOrigin(pickerOrigin)
      .setTitle('Escolher pasta no Google Drive')
      .setCallback((data: any) => {
        if (data.action === googlePicker.Action.PICKED) {
          const doc = data.docs?.[0];
          if (doc?.id) {
            resolve({ id: doc.id, name: doc.name || 'Pasta selecionada' });
          } else {
            resolve(null);
          }
        } else if (data.action === googlePicker.Action.CANCEL) {
          resolve(null);
        }
      });

    const pickerApiKey = import.meta.env.VITE_GOOGLE_PICKER_API_KEY;
    if (pickerApiKey) {
      builder.setDeveloperKey(pickerApiKey);
    }

    const picker = builder.build();
    picker.setVisible(true);
  });
}
