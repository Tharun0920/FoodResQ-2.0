import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

export const SUPPORTED_LANGUAGES = [
  { code: 'en', label: 'English', speechLocale: 'en-US' },
  { code: 'es', label: 'Español', speechLocale: 'es-ES' },
  { code: 'fr', label: 'Français', speechLocale: 'fr-FR' },
  { code: 'hi', label: 'हिन्दी', speechLocale: 'hi-IN' },
  { code: 'te', label: 'తెలుగు', speechLocale: 'te-IN' },
] as const;

const resources = {
  en: {
    translation: {
      greeting: {
        morning: 'Good Morning',
        afternoon: 'Good Afternoon',
        evening: 'Good Evening',
        welcomeLine: 'Welcome to FoodResQ2.0',
      },
      nav: {
        overview: 'Overview',
        users: 'Users & Approvals',
        donations: 'Donations',
        requests: 'Food Requests',
        inventory: 'Inventory & Safety',
        forecasting: 'AI Forecasting & SHAP',
        matching: 'Smart Matching (25 km)',
        quantumLab: 'Quantum Lab',
        transactions: 'Transactions & OTP',
        maps: 'Maps & Live Tracking',
        assistant: 'AI & Voice Assistant',
        reports: 'Reports & Exports',
        feedback: 'Feedback',
        audit: 'Audit & Settings',
        profile: 'Profile & Security',
        signOut: 'Sign Out',
      },
      search: {
        placeholder: 'Search Transaction ID, food, donor, recipient, or status...',
        noResults: 'No authorized records matched your query.',
      },
      common: {
        save: 'Save Changes',
        cancel: 'Cancel',
        submit: 'Submit',
        loading: 'Loading...',
        refresh: 'Refresh',
        exportCsv: 'Download CSV',
        exportPdf: 'Download PDF',
      },
    },
  },
  es: {
    translation: {
      greeting: {
        morning: 'Buenos Días',
        afternoon: 'Buenas Tardes',
        evening: 'Buenas Noches',
        welcomeLine: 'Welcome to FoodResQ2.0',
      },
      nav: {
        overview: 'Resumen',
        users: 'Usuarios y Aprobaciones',
        donations: 'Donaciones',
        requests: 'Solicitudes',
        inventory: 'Inventario y Seguridad',
        forecasting: 'Pronóstico IA y SHAP',
        matching: 'Emparejamiento (25 km)',
        quantumLab: 'Laboratorio Cuántico',
        transactions: 'Transacciones y OTP',
        maps: 'Mapas y Rastreo GPS',
        assistant: 'Asistente IA y Voz',
        reports: 'Informes y Exportación',
        feedback: 'Comentarios',
        audit: 'Auditoría y Ajustes',
        profile: 'Perfil y Seguridad',
        signOut: 'Cerrar Sesión',
      },
      search: {
        placeholder: 'Buscar ID de transacción, alimento, donante o estado...',
        noResults: 'No se encontraron registros autorizados.',
      },
      common: {
        save: 'Guardar Cambios',
        cancel: 'Cancelar',
        submit: 'Enviar',
        loading: 'Cargando...',
        refresh: 'Actualizar',
        exportCsv: 'Descargar CSV',
        exportPdf: 'Descargar PDF',
      },
    },
  },
  fr: {
    translation: {
      greeting: {
        morning: 'Bonjour',
        afternoon: 'Bon Après-Midi',
        evening: 'Bonsoir',
        welcomeLine: 'Welcome to FoodResQ2.0',
      },
      nav: {
        overview: 'Vue d’ensemble',
        users: 'Utilisateurs',
        donations: 'Dons Alimentaires',
        requests: 'Demandes',
        inventory: 'Inventaire et Sécurité',
        forecasting: 'Prévisions IA & SHAP',
        matching: 'Appariement (25 km)',
        quantumLab: 'Laboratoire Quantique',
        transactions: 'Transactions & OTP',
        maps: 'Cartes & Suivi GPS',
        assistant: 'Assistant IA & Voix',
        reports: 'Rapports & Exports',
        feedback: 'Avis',
        audit: 'Audit & Paramètres',
        profile: 'Profil & Sécurité',
        signOut: 'Déconnexion',
      },
      search: {
        placeholder: 'Rechercher ID transaction, aliment, donateur ou statut...',
        noResults: 'Aucun enregistrement autorisé trouvé.',
      },
      common: {
        save: 'Enregistrer',
        cancel: 'Annuler',
        submit: 'Soumettre',
        loading: 'Chargement...',
        refresh: 'Actualiser',
        exportCsv: 'Télécharger CSV',
        exportPdf: 'Télécharger PDF',
      },
    },
  },
  hi: {
    translation: {
      greeting: {
        morning: 'सुप्रभात (Good Morning)',
        afternoon: 'नमस्कार (Good Afternoon)',
        evening: 'शुभ संध्या (Good Evening)',
        welcomeLine: 'Welcome to FoodResQ2.0',
      },
      nav: {
        overview: 'सारांश',
        users: 'उपयोगकर्ता प्रबंधन',
        donations: 'भोजन दान',
        requests: 'भोजन अनुरोध',
        inventory: 'इन्वेंट्री और सुरक्षा',
        forecasting: 'AI पूर्वानुमान और SHAP',
        matching: 'स्मार्ट मैचिंग (25 किमी)',
        quantumLab: 'क्वांटम लैब',
        transactions: 'लेनदेन और OTP',
        maps: 'मैप और लाइव GPS',
        assistant: 'AI और वॉइस असिस्टेंट',
        reports: 'रिपोर्ट और निर्यात',
        feedback: 'प्रतिक्रिया',
        audit: 'ऑडिट और सेटिंग्स',
        profile: 'प्रोफ़ाइल और सुरक्षा',
        signOut: 'साइन आउट',
      },
      search: {
        placeholder: 'लेनदेन ID, भोजन, दाता, प्राप्तकर्ता या स्थिति खोजें...',
        noResults: 'कोई अधिकृत रिकॉर्ड नहीं मिला।',
      },
      common: {
        save: 'सहेजें',
        cancel: 'रद्द करें',
        submit: 'जमा करें',
        loading: 'लोड हो रहा है...',
        refresh: 'ताज़ा करें',
        exportCsv: 'CSV डाउनलोड',
        exportPdf: 'PDF डाउनलोड',
      },
    },
  },
  te: {
    translation: {
      greeting: {
        morning: 'శుభోదయం (Good Morning)',
        afternoon: 'శుభ మధ్యాహ్నం (Good Afternoon)',
        evening: 'శుభ సాయంత్రం (Good Evening)',
        welcomeLine: 'Welcome to FoodResQ2.0',
      },
      nav: {
        overview: 'సారాంశం',
        users: 'వినియోగదారులు',
        donations: 'ఆహార దానాలు',
        requests: 'ఆహార అభ్యర్థనలు',
        inventory: 'ఇన్వెంటరీ & భద్రత',
        forecasting: 'AI అంచనా & SHAP',
        matching: 'స్మార్ట్ మ్యాచింగ్ (25 కి.మీ)',
        quantumLab: 'క్వాంటం ల్యాబ్',
        transactions: 'లావాదేవీలు & OTP',
        maps: 'మ్యాప్ & లైవ్ GPS',
        assistant: 'AI & వాయిస్ అసిస్టెంట్',
        reports: 'నివేదికలు & ఎగుమతి',
        feedback: 'అభిప్రాయాలు',
        audit: 'ఆడిట్ & సెట్టింగ్స్',
        profile: 'ప్రొఫైల్ & భద్రత',
        signOut: 'సైన్ అవుట్',
      },
      search: {
        placeholder: 'లావాదేవీ ID, ఆహారం, దాత లేదా స్థితి శోధించండి...',
        noResults: 'అధికారిక రికార్డులు కనుగొనబడలేదు.',
      },
      common: {
        save: 'సేవ్ చేయండి',
        cancel: 'రద్దు చేయండి',
        submit: 'సమర్పించండి',
        loading: 'లోడ్ అవుతోంది...',
        refresh: 'రిఫ్రెష్',
        exportCsv: 'CSV డౌన్‌లోడ్',
        exportPdf: 'PDF డౌన్‌లోడ్',
      },
    },
  },
};

i18n.use(initReactI18next).init({
  resources,
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

export function formatLocaleDate(isoString: string | null | undefined, lang: string): string {
  if (!isoString) return '—';
  try {
    const dt = new Date(isoString);
    if (Number.isNaN(dt.getTime())) return String(isoString);
    return new Intl.DateTimeFormat(lang || 'en', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(dt);
  } catch {
    return String(isoString);
  }
}

export function formatLocaleNumber(val: number | null | undefined, lang: string): string {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '0';
  try {
    return new Intl.NumberFormat(lang || 'en', { maximumFractionDigits: 2 }).format(Number(val));
  } catch {
    return String(val);
  }
}

export default i18n;
