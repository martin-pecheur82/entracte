// =====================================================================
// ENTRACTE — Logique applicative (version sécurisée)
//
// ⚠️ AVANT DE PUBLIER SUR UN DÉPÔT PUBLIC :
//   1. ROTEZ la clé API ci-dessous (l'ancienne a fui dans l'historique
//      git) : Google Cloud Console → APIs & Services → Credentials.
//   2. Restreignez la nouvelle clé : HTTP referrers = vos domaines,
//      API limitées à Identity Toolkit + Cloud Firestore.
//   3. Activez Firebase App Check (reCAPTCHA v3) pour ce projet.
//   4. Déployez firestore.rules (fichier joint au dépôt).
// =====================================================================

import { initializeApp } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-app.js";
import { getFirestore, collection, addDoc, updateDoc, onSnapshot, query, where, deleteDoc, doc, serverTimestamp, enableIndexedDbPersistence } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-firestore.js";
import { getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword, onAuthStateChanged, signOut, setPersistence, browserLocalPersistence } from "https://www.gstatic.com/firebasejs/11.1.0/firebase-auth.js";

const firebaseConfig = {
    apiKey: "AIzaSyC5r7vYlrmFQd2zR_YZSYkK_XqFsXvayOE", // ← À ROTER AVANT PUBLICATION
    authDomain: "fir-84302.firebaseapp.com",
    projectId: "fir-84302",
    storageBucket: "fir-84302.firebasestorage.app",
    messagingSenderId: "856418485712",
    appId: "1:856418485712:web:19b408f133b2697cb5a5d5"
};

const app = initializeApp(firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

try { enableIndexedDbPersistence(db); } catch (err) {}
setPersistence(auth, browserLocalPersistence);

let currentUser = null;
let allPieces = [];
let unsubscribe = null;
let isSignUp = false;

// =====================================================================
// 0. UTILITAIRES DE SÉCURITÉ
// =====================================================================

/** Email masqué pour l'affichage public : j•••••@domaine.tld */
function maskEmail(email) {
    const s = String(email ?? '');
    const at = s.lastIndexOf('@');
    if (at <= 0) return 'compte connecté';
    return s[0] + '•••••' + s.slice(at);
}

/** N'accepte QUE les URL HTTPS (bloque http:, javascript:, data:, etc.). */
function getSafeHttpUrl(value) {
    try {
        const url = new URL(value);
        return url.protocol === 'https:' ? url.href : null;
    } catch {
        return null;
    }
}

// Accepter les formats YouTube classiques et youtu.be.
function getYouTubeEmbedUrl(value) {
    const safeUrl = getSafeHttpUrl(value);
    if (!safeUrl) return null;

    try {
        const url = new URL(safeUrl);
        let videoId = '';

        if (url.hostname === 'youtu.be' || url.hostname === 'www.youtu.be') {
            videoId = url.pathname.split('/').filter(Boolean)[0] || '';
        } else if (
            ['youtube.com', 'www.youtube.com', 'm.youtube.com',
             'youtube-nocookie.com', 'www.youtube-nocookie.com']
                .includes(url.hostname)
        ) {
            if (url.pathname === '/watch') {
                videoId = url.searchParams.get('v') || '';
            } else {
                const match = url.pathname.match(
                    /^\/(?:embed|shorts|live)\/([a-zA-Z0-9_-]+)/
                );
                videoId = match ? match[1] : '';
            }
        }

        if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) return null;
        return `https://www.youtube-nocookie.com/embed/${videoId}`;
    } catch {
        return null;
    }
}

// =====================================================================
// 1. AUTHENTIFICATION
// =====================================================================

const authScreen = document.getElementById('auth-screen');
const mainContent = document.getElementById('main-content');
const authForm = document.getElementById('auth-form');
const toggleAuthBtn = document.getElementById('toggle-auth-mode');
const authSubmitBtn = document.getElementById('auth-submit-btn');

toggleAuthBtn.addEventListener('click', () => {
    isSignUp = !isSignUp;
    authSubmitBtn.innerText = isSignUp ? "Créer mon carnet" : "Se connecter";
    toggleAuthBtn.innerText = isSignUp ? "Déjà un compte ? Se connecter" : "S'inscrire";
});

authForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = document.getElementById('auth-email').value;
    const password = document.getElementById('auth-password').value;
    try {
        if (isSignUp) await createUserWithEmailAndPassword(auth, email, password);
        else await signInWithEmailAndPassword(auth, email, password);
    } catch (err) {
        // Message volontairement générique : empêche l'énumération de comptes
        // (on ne révèle ni si l'email existe, ni si c'est le mot de passe qui échoue).
        console.warn('Erreur auth:', err.code);
        alert("Erreur d'authentification. Vérifiez vos identifiants.");
    }
});

document.getElementById('logout-btn').addEventListener('click', () => signOut(auth));

onAuthStateChanged(auth, (user) => {
    if (user) {
        currentUser = user;
        // Vie privée : on n'affiche jamais l'email en clair
        document.getElementById('user-display').innerText = maskEmail(user.email);
        authScreen.style.display = 'none';
        mainContent.classList.replace('opacity-0', 'opacity-100');
        mainContent.classList.remove('pointer-events-none');
        loadPieces();
    } else {
        currentUser = null;
        authScreen.style.display = 'flex';
        mainContent.classList.replace('opacity-100', 'opacity-0');
        mainContent.classList.add('pointer-events-none');
        if (unsubscribe) unsubscribe();
    }
});

// =====================================================================
// 2. DONNÉES FIRESTORE
// =====================================================================
// NB : la vraie isolation repose sur firestore.rules (server-side).
// Les vérifications ci-dessous ne sont qu'une ceinture de bretelles.

function loadPieces() {
    if (unsubscribe) unsubscribe();
    const q = query(collection(db, "pieces"), where("userId", "==", currentUser.uid));
    unsubscribe = onSnapshot(q, (snapshot) => {
        allPieces = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
        applyFilters();
    }, (err) => {
        console.error('Erreur Firestore :', err.code);
    });
}

window.applyFilters = () => {
    const search = document.getElementById('search-input').value.toLowerCase();
    const sort = document.getElementById('sort-select').value;

    let filtered = allPieces.filter(p =>
        (p.title || '').toLowerCase().includes(search) ||
        (p.author || '').toLowerCase().includes(search) ||
        (p.venue && p.venue.toLowerCase().includes(search))
    );

    filtered.sort((a, b) => {
        switch(sort) {
            case 'date-desc': return new Date(b.viewDate || 0) - new Date(a.viewDate || 0);
            case 'date-asc': return new Date(a.viewDate || 0) - new Date(b.viewDate || 0);
            case 'rating-desc': return b.rating - a.rating;
            case 'venue-asc': return (a.venue || '').localeCompare(b.venue || '');
            default: return 0;
        }
    });

    renderPieces(filtered);
    renderTopFiveInModal();
};

// =====================================================================
// 3. RENDU — SANS innerHTML AVEC DONNÉES UTILISATEUR
// =====================================================================

window.renderPieces = (data) => {
    const listEl = document.getElementById('theater-list');
    const loading = document.getElementById('loading');
    if (loading) loading.remove();
    listEl.replaceChildren();

    data.forEach(piece => {
        const color = getColorByRating(piece.rating);
        const card = document.createElement('div');
        card.className = "theater-card bg-white rounded-[2.5rem] p-7 shadow-sm border border-gray-100 flex flex-col relative overflow-hidden cursor-pointer";

        // Squelette HTML statique : AUCUNE donnée utilisateur interpolée
        card.innerHTML = `
            <div class="flex justify-between items-start mb-6">
                <div class="rating-badge w-12 h-12 rounded-xl flex items-center justify-center text-white font-black shadow-md"></div>
                <button type="button" class="del-btn w-10 h-10 flex items-center justify-center text-gray-200 hover:text-red-400 transition" aria-label="Supprimer ce souvenir"><i class="fas fa-trash-alt text-sm"></i></button>
            </div>
            <h3 class="text-xl font-bold text-gray-900 leading-tight mb-1 line-clamp-2"></h3>
            <p class="text-gray-400 text-sm font-medium line-clamp-1 mb-6"></p>
            <div class="mt-auto pt-4 flex items-center text-[10px] font-black uppercase tracking-widest text-gray-300 border-t border-gray-50">
                <i class="fas fa-calendar-alt mr-2"></i><span class="card-date"></span>
            </div>
        `;

        // Les données sont injectées par propriétés / textContent => anti-XSS
        const badge = card.querySelector('.rating-badge');
        badge.style.backgroundColor = color;
        badge.textContent = piece.rating;
        card.querySelector('h3').textContent = piece.title;
        card.querySelector('p').textContent = piece.author;
        card.querySelector('.card-date').textContent =
            piece.viewDate ? new Date(piece.viewDate).toLocaleDateString('fr-FR') : 'Date libre';

        card.addEventListener('click', () => openViewModal(piece.id));
        card.querySelector('.del-btn').addEventListener('click', (e) => {
            e.stopPropagation();
            deletePiece(piece.id);
        });

        listEl.appendChild(card);
    });
};

// PANTHÉON
window.openTopFiveModal = () => {
    document.getElementById('top-five-modal').classList.replace('hidden', 'flex');
    document.body.classList.add('modal-open');
    renderTopFiveInModal();
};

window.renderTopFiveInModal = () => {
    const topFive = allPieces
        .filter(p => p.isTopFive)
        .sort((a, b) => (a.topRank || 99) - (b.topRank || 99))
        .slice(0, 5);

    const list = document.getElementById('pantheon-list');
    const emptyMsg = document.getElementById('pantheon-empty');

    if (topFive.length > 0) {
        emptyMsg.classList.add('hidden');
        list.replaceChildren();

        topFive.forEach((p, i) => {
            const item = document.createElement('div');
            item.className = "flex items-center gap-4 bg-white/5 p-4 rounded-3xl border border-white/5 hover:bg-white/10 transition cursor-pointer";

            item.innerHTML = `
                <div class="top-rank-circle w-10 h-10 rounded-full flex items-center justify-center font-black flex-shrink-0"></div>
                <div class="flex-grow min-w-0">
                    <h4 class="font-bold truncate text-sm"></h4>
                    <p class="text-[10px] text-gray-500 uppercase tracking-widest"></p>
                </div>
                <div class="flex flex-col gap-1">
                    <button type="button" class="rank-up w-8 h-8 rounded-lg bg-white/5 hover:bg-white/20 flex items-center justify-center text-xs" aria-label="Monter">↑</button>
                    <button type="button" class="rank-down w-8 h-8 rounded-lg bg-white/5 hover:bg-white/20 flex items-center justify-center text-xs" aria-label="Descendre">↓</button>
                </div>
            `;

            item.querySelector('.top-rank-circle').textContent = i + 1;
            item.querySelector('h4').textContent = p.title;
            item.querySelector('p').textContent = p.venue || 'Théâtre';

            item.addEventListener('click', () => openViewModal(p.id));
            item.querySelector('.rank-up').addEventListener('click', (e) => {
                e.stopPropagation();
                moveRank(p.id, -1);
            });
            item.querySelector('.rank-down').addEventListener('click', (e) => {
                e.stopPropagation();
                moveRank(p.id, 1);
            });

            list.appendChild(item);
        });
    } else {
        list.replaceChildren();
        emptyMsg.classList.remove('hidden');
    }
};

window.toggleTopFiveFromView = async (id) => {
    const piece = allPieces.find(p => p.id === id);
    if (!piece) return;
    // Ceinture de bretelles : la règle Firestore reste la vraie protection
    if (piece.userId !== currentUser.uid) return;

    const currentTopCount = allPieces.filter(p => p.isTopFive).length;

    if (!piece.isTopFive && currentTopCount >= 5) {
        alert("Votre Panthéon est déjà plein ! Retirez un spectacle pour en ajouter un nouveau.");
        return;
    }

    const newState = !piece.isTopFive;
    await updateDoc(doc(db, "pieces", id), {
        isTopFive: newState,
        topRank: newState ? currentTopCount + 1 : null
    });

    updateStarIcon(id, newState);
};

function updateStarIcon(id, isTop) {
    const btn = document.getElementById('view-star-btn');
    if (isTop) {
        btn.classList.replace('bg-gray-50', 'bg-amber-400');
        btn.classList.replace('text-gray-200', 'text-white');
        btn.classList.add('text-white');
        btn.classList.remove('text-gray-400');
    } else {
        btn.classList.replace('bg-amber-400', 'bg-gray-50');
        btn.classList.replace('text-white', 'text-gray-400');
        btn.classList.add('text-gray-400');
    }
}

window.moveRank = async (id, dir) => {
    const topFive = allPieces.filter(p => p.isTopFive).sort((a, b) => (a.topRank || 0) - (b.topRank || 0));
    const idx = topFive.findIndex(p => p.id === id);
    const newIdx = idx + dir;
    if (newIdx >= 0 && newIdx < topFive.length) {
        const other = topFive[newIdx];
        await updateDoc(doc(db, "pieces", id), { topRank: other.topRank });
        await updateDoc(doc(db, "pieces", other.id), { topRank: topFive[idx].topRank });
    }
};

// =====================================================================
// 4. MODALES
// =====================================================================

window.openFormModal = (id = null) => {
    const form = document.getElementById('piece-form');
    form.reset();
    document.getElementById('edit-id').value = id || '';
    document.getElementById('form-title').innerText = id ? "Modifier le souvenir" : "Nouveau Souvenir";
    if (id) {
        const p = allPieces.find(p => p.id === id);
        if (!p || p.userId !== currentUser.uid) return;
        document.getElementById('title').value = p.title;
        document.getElementById('author').value = p.author;
        document.getElementById('venue').value = p.venue || '';
        document.getElementById('view-date-input').value = p.viewDate || '';
        document.getElementById('rating').value = p.rating;
        document.getElementById('rating-val').innerText = p.rating;
        document.getElementById('critique').value = p.critique || '';
        document.getElementById('youtube-url').value = p.youtubeUrl || '';
        document.getElementById('website-url').value = p.websiteUrl || '';
        document.getElementById('image-urls').value =
            Array.isArray(p.imageUrls) ? p.imageUrls.join('\n') : '';
    } else {
        document.getElementById('rating-val').innerText = "3";
        document.getElementById('rating').value = 3;
    }
    document.getElementById('form-modal').classList.replace('hidden', 'flex');
    document.body.classList.add('modal-open');
};

window.closeModals = () => {
    document.querySelectorAll('#view-modal, #form-modal, #top-five-modal').forEach(m => {
        m.classList.replace('flex', 'hidden');
    });
    document.body.classList.remove('modal-open');
};

document.getElementById('piece-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const id = document.getElementById('edit-id').value;
    const data = {
        title: document.getElementById('title').value,
        author: document.getElementById('author').value,
        venue: document.getElementById('venue').value,
        viewDate: document.getElementById('view-date-input').value,
        rating: parseFloat(document.getElementById('rating').value),
        critique: document.getElementById('critique').value,
        youtubeUrl: document.getElementById('youtube-url').value.trim(),
        websiteUrl: document.getElementById('website-url').value.trim(),
        imageUrls: document.getElementById('image-urls').value
            .split(/\r?\n/)
            .map(url => url.trim())
            .filter(Boolean),
        userId: currentUser.uid,
        updatedAt: serverTimestamp()
    };
    if (id) await updateDoc(doc(db, "pieces", id), data);
    else { data.createdAt = serverTimestamp(); await addDoc(collection(db, "pieces"), data); }
    closeModals();
});

window.openViewModal = (id) => {
    closeModals();

    const p = allPieces.find(p => p.id === id);
    if (!p) return;
    const color = getColorByRating(p.rating);

    // Toutes les valeurs passent par textContent / propriétés => anti-XSS
    document.getElementById('view-header-color').style.backgroundColor = color;
    const ratingEl = document.getElementById('view-rating');
    ratingEl.style.backgroundColor = color;
    ratingEl.innerText = p.rating;
    document.getElementById('view-title').innerText = p.title;
    document.getElementById('view-author').innerText = p.author;
    document.getElementById('view-venue').innerText = p.venue || 'Théâtre libre';
    document.getElementById('view-date').innerText = p.viewDate ? new Date(p.viewDate).toLocaleDateString('fr-FR', {day: 'numeric', month: 'long', year: 'numeric'}) : 'Date inconnue';
    document.getElementById('view-critique').innerText = p.critique || "Aucun ressenti enregistré.";

    renderPieceMedia(p);

    const starBtn = document.getElementById('view-star-btn');
    starBtn.onclick = () => toggleTopFiveFromView(id);
    updateStarIcon(id, p.isTopFive);

    document.getElementById('view-edit-btn').onclick = () => {
        closeModals();
        openFormModal(id);
    };

    document.getElementById('view-modal').classList.replace('hidden', 'flex');
    document.body.classList.add('modal-open');
};

window.deletePiece = async (id) => {
    const piece = allPieces.find(p => p.id === id);
    if (!piece || piece.userId !== currentUser.uid) return; // jamais le souvenir d'autrui
    if (confirm("Voulez-vous vraiment supprimer ce souvenir ?")) {
        await deleteDoc(doc(db, "pieces", id));
    }
};

function getColorByRating(r) {
    if (r >= 4.5) return '#D4AF37';
    if (r >= 4.0) return '#E67E22';
    if (r >= 3.0) return '#706fd3';
    if (r >= 2.0) return '#34ace0';
    return '#aaa69d';
}
document.getElementById('rating').addEventListener('input', e => document.getElementById('rating-val').innerText = e.target.value);

// =====================================================================
// 5. MÉDIAS (vidéo, galerie, site officiel)
// =====================================================================

function renderPieceMedia(piece) {
    const container = document.getElementById('view-media-section');
    const videoSection = document.getElementById('view-video-section');
    const gallerySection = document.getElementById('view-gallery-section');
    const websiteSection = document.getElementById('view-website-section');
    const video = document.getElementById('view-video');
    const gallery = document.getElementById('view-gallery');
    const website = document.getElementById('view-website');

    // Réinitialiser pour ne pas conserver les médias de la fiche précédente.
    video.src = '';
    gallery.replaceChildren();
    website.removeAttribute('href');
    videoSection.classList.add('hidden');
    gallerySection.classList.add('hidden');
    websiteSection.classList.add('hidden');
    container.classList.add('hidden');

    // Vidéo YouTube (URL déjà validée et convertie en embed nocookie).
    const embedUrl = getYouTubeEmbedUrl(piece.youtubeUrl || '');
    if (embedUrl) {
        video.src = embedUrl;
        videoSection.classList.remove('hidden');
        container.classList.remove('hidden');
    }

    // Galerie photo : HTTPS uniquement, éléments créés via DOM API.
    const imageUrls = Array.isArray(piece.imageUrls)
        ? [...new Set(piece.imageUrls
            .map(url => typeof url === 'string' ? getSafeHttpUrl(url) : null)
            .filter(Boolean))]
        : [];

    if (imageUrls.length) {
        gallery.replaceChildren();

        imageUrls.forEach((url, index) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className =
                'flex-shrink-0 snap-start overflow-hidden rounded-2xl ' +
                'bg-gray-100 focus:outline-none focus:ring-2 focus:ring-black';
            button.setAttribute('aria-label', `Agrandir la photo ${index + 1}`);

            const img = document.createElement('img');
            img.src = url;
            img.alt = `Photo ${index + 1}`;
            img.loading = 'lazy';
            img.referrerPolicy = 'no-referrer';
            img.className =
                'h-48 w-64 object-cover transition duration-300 hover:scale-105';

            img.onerror = () => {
                button.remove();
                if (!gallery.querySelector('img')) {
                    gallerySection.classList.add('hidden');
                }
                if (
                    videoSection.classList.contains('hidden') &&
                    websiteSection.classList.contains('hidden') &&
                    gallerySection.classList.contains('hidden')
                ) {
                    container.classList.add('hidden');
                }
            };

            button.appendChild(img);
            button.addEventListener('click', () => openPhotoLightbox(imageUrls, index));
            gallery.appendChild(button);
        });

        gallerySection.classList.remove('hidden');
        container.classList.remove('hidden');
    }

    // Site officiel : HTTPS uniquement.
    const websiteUrl = getSafeHttpUrl(piece.websiteUrl || '');
    if (websiteUrl) {
        website.href = websiteUrl;
        websiteSection.classList.remove('hidden');
        container.classList.remove('hidden');
    }
}

// =====================================================================
// 6. VISIONNEUSE (LIGHTBOX)
// =====================================================================

let lightboxImages = [];
let lightboxIndex = 0;

window.openPhotoLightbox = (images, index) => {
    lightboxImages = images;
    lightboxIndex = index;
    updateLightboxPhoto();

    const lightbox = document.getElementById('photo-lightbox');
    lightbox.classList.remove('hidden');
    lightbox.classList.add('flex');
    document.body.classList.add('modal-open');
};

function updateLightboxPhoto() {
    if (!lightboxImages.length) return;

    document.getElementById('lightbox-image').src = lightboxImages[lightboxIndex];
    document.getElementById('lightbox-counter').textContent =
        `${lightboxIndex + 1} / ${lightboxImages.length}`;

    document.getElementById('photo-prev').classList.toggle(
        'hidden', lightboxImages.length < 2
    );
    document.getElementById('photo-next').classList.toggle(
        'hidden', lightboxImages.length < 2
    );
}

window.changeLightboxPhoto = (direction) => {
    if (!lightboxImages.length) return;

    lightboxIndex =
        (lightboxIndex + direction + lightboxImages.length) % lightboxImages.length;

    updateLightboxPhoto();
};

window.closePhotoLightbox = () => {
    const lightbox = document.getElementById('photo-lightbox');
    lightbox.classList.add('hidden');
    lightbox.classList.remove('flex');
    document.getElementById('lightbox-image').src = '';
    lightboxImages = [];

    if (!document.querySelector(
        '#view-modal.flex, #form-modal.flex, #top-five-modal.flex'
    )) {
        document.body.classList.remove('modal-open');
    }
};

// Navigation au clavier dans la visionneuse.
document.addEventListener('keydown', event => {
    const lightbox = document.getElementById('photo-lightbox');
    if (lightbox.classList.contains('hidden')) return;

    if (event.key === 'Escape') closePhotoLightbox();
    if (event.key === 'ArrowLeft') changeLightboxPhoto(-1);
    if (event.key === 'ArrowRight') changeLightboxPhoto(1);
});

// =====================================================================
// 7. CÂBLAGE DES ÉVÉNEMENTS STATIQUES (remplace tous les onclick inline)
// =====================================================================

document.getElementById('pantheon-btn').addEventListener('click', openTopFiveModal);
document.getElementById('new-piece-btn').addEventListener('click', () => openFormModal());
document.getElementById('topfive-close-btn').addEventListener('click', closeModals);
document.getElementById('view-close-btn').addEventListener('click', closeModals);
document.getElementById('form-cancel-btn').addEventListener('click', closeModals);
document.getElementById('lightbox-close-btn').addEventListener('click', closePhotoLightbox);
document.getElementById('photo-prev').addEventListener('click', () => changeLightboxPhoto(-1));
document.getElementById('photo-next').addEventListener('click', () => changeLightboxPhoto(1));

document.getElementById('search-input').addEventListener('input', applyFilters);
document.getElementById('sort-select').addEventListener('change', applyFilters);

// Fermeture au clic sur le fond des modales ; le contenu ne propage pas.
['view-modal', 'form-modal', 'top-five-modal'].forEach(id => {
    const modal = document.getElementById(id);
    modal.addEventListener('click', (e) => {
        if (e.target === modal) closeModals();
    });
    const card = modal.querySelector('[data-modal-card]');
    if (card) card.addEventListener('click', (e) => e.stopPropagation());
});

const lightbox = document.getElementById('photo-lightbox');
lightbox.addEventListener('click', (e) => {
    if (e.target === lightbox) closePhotoLightbox();
});

// =====================================================================
// 8. SERVICE WORKER
// NB : auditez sw.js avant publication — un SW qui met en cache les
// réponses Firestore ou les pages authentifiées est un piège de vie privée.
// =====================================================================

if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => {
        navigator.serviceWorker.register('sw.js')
            .then(() => console.log('Service Worker enregistré !'))
            .catch(err => console.error('Erreur SW:', err));
    });
}
