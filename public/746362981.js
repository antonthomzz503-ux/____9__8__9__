const app = document.getElementById("app");

const el = (tag, className = "", text = "") => {
    const node = document.createElement(tag);

    if (className) {
        node.className = className;
    }

    if (text) {
        node.textContent = text;
    }

    return node;
};

const attr = (node, attributes = {}) => {
    for (const [key, value] of Object.entries(attributes)) {
        if (value !== null && value !== undefined) {
            node.setAttribute(key, String(value));
        }
    }

    return node;
};

const lucide = (name, className = "") => {
    const node = el(
        "i",
        className
    );

    node.setAttribute(
        "data-lucide",
        name
    );

    return node;
};

const append = (parent, ...children) => {
    parent.append(...children);
    return parent;
};

const fragment = document.createDocumentFragment();

const main = el(
    "main",
    "mx-auto flex min-h-[100dvh] " +
    "w-full max-w-full flex-col " +
    "px-4 pt-6 pb-4 sm:px-6"
);

const mainContent = el(
    "div",
    "flex-1"
);

const header = el(
    "section",
    "mb-7"
);

const brandRow = el(
    "div",
    "mb-3 flex items-center gap-2"
);

const brandTitle = el(
    "h1",
    "text-[25px] font-semibold tracking-[-1.1px]"
);

const brandName = el(
    "span",
    "bg-gradient-to-r from-white via-neutral-700 " +
    "to-white bg-[length:200%_100%] bg-clip-text " +
    "text-transparent animate-[shimmer_8s_ease-in-out_infinite]",
    "Fuck-UC"
);

const brandBadge = el(
    "span",
    "rounded-full border border-neutral-700 bg-neutral-900 " +
    "px-1.5 py-0.5 text-[9px] font-medium " +
    "tracking-wide text-neutral-400",
    "Downloader"
);

append(
    brandTitle,
    brandName
);

append(
    brandRow,
    brandTitle,
    brandBadge
);

const description = el(
    "p",
    "max-w-[390px] text-[11px] " +
    "leading-[1.8] text-neutral-500",
    "Alat pengunduh video UC Drive " +
    "dengan pengalaman yang sederhana, " +
    "cepat, dan nyaman digunakan."
);

const features = el(
    "div",
    "mt-4 flex flex-wrap gap-1.5"
);

const featureClass = [
    "flex",
    "items-center",
    "gap-1.5",
    "rounded-md",
    "border",
    "border-neutral-800",
    "bg-neutral-950",
    "px-2",
    "py-1.5",
    "text-[9px]",
    "font-medium",
    "text-neutral-300"
].join(" ");

const featureData = [
    ["ban", "Tanpa Iklan"],
    ["badge-check", "Gratis"],
    ["infinity", "Tanpa Batas"]
];

for (const [name, label] of featureData) {
    const item = el(
        "span",
        featureClass
    );

    append(
        item,
        lucide(
            name,
            "h-3 w-3 text-neutral-400"
        ),
        document.createTextNode(label)
    );

    features.appendChild(item);
}

append(
    header,
    brandRow,
    description,
    features
);

const form = el(
    "section",
    "rounded-xl border border-neutral-800/90 " +
    "bg-[#0d0d0d] p-3 shadow-[0_8px_30px_rgba(0,0,0,0.2)]"
);

const formHeader = el(
    "div",
    "mb-2.5 flex " +
    "items-center justify-between"
);

const formLabel = attr(
    el(
        "label",
        "text-[10px] font-medium text-neutral-300",
        "Tautan UC Drive"
    ), {
        for: "shareUrl"
    }
);

const shareBadge = el(
    "span",
    "text-[9px] tracking-wide text-neutral-600",
    "SHARE URL"
);

append(
    formHeader,
    formLabel,
    shareBadge
);

const inputWrapper = el(
    "div",
    "flex h-10 items-center gap-2 rounded-lg " +
    "border border-neutral-800 bg-[#080808] px-2.5 " +
    "transition-colors focus-within:border-neutral-600"
);

const shareInput = attr(
    el(
        "input",
        "h-full min-w-0 flex-1 bg-transparent text-[11px] " +
        "text-white outline-none placeholder:text-neutral-600"
    ), {
        id: "shareUrl",
        type: "url",
        autocomplete: "off",
        spellcheck: "false",
        placeholder: "Tempel tautan UC Drive di sini..."
    }
);

const pasteButton = attr(
    el(
        "button",
        "flex h-7 shrink-0 items-center gap-1.5 " +
        "rounded-md px-2 text-[10px] font-medium " +
        "text-neutral-400 transition hover:bg-neutral-800 hover:text-white"
    ), {
        id: "pasteButton",
        type: "button",
        "aria-label": "Tempel tautan"
    }
);

append(
    pasteButton,
    lucide(
        "clipboard-paste",
        "h-3 w-3"
    ),
    document.createTextNode("Tempel")
);

append(
    inputWrapper,
    lucide(
        "link-2",
        "h-3.5 w-3.5 shrink-0 text-neutral-500"
    ),
    shareInput,
    pasteButton
);

const extractButton = attr(
    el(
        "button",
        "mt-2.5 flex h-9 w-full items-center justify-center " +
        "gap-2 rounded-lg bg-white text-[11px] font-semibold " +
        "text-black shadow-[0_2px_12px_rgba(255,255,255,0.06)] " +
        "transition hover:bg-neutral-200 active:scale-[0.99] " +
        "disabled:cursor-not-allowed disabled:opacity-50"
    ), {
        id: "extractButton",
        type: "button"
    }
);

append(
    extractButton,
    lucide(
        "scan-search",
        "h-3.5 w-3.5"
    ),
    el(
        "span",
        "",
        "Ekstrak"
    )
);

const formMessage = attr(
    el(
        "p",
        "mt-2 hidden text-[10px] leading-relaxed text-red-400"
    ), {
        id: "formMessage"
    }
);

append(
    form,
    formHeader,
    inputWrapper,
    extractButton,
    formMessage
);


const resultsSection = attr(
    el(
        "section",
        "mt-6 hidden"
    ), {
        id: "resultsSection"
    }
);

const resultsHeader = el(
    "div",
    "mb-2.5 flex items-center justify-between"
);

const resultsTitleWrapper = el(
    "div",
    "flex items-center gap-2"
);

const resultsTitle = el(
    "h2",
    "text-[12px] font-semibold text-white",
    "Hasil Ekstraksi"
);

const totalVideos = attr(
    el(
        "span",
        "rounded border border-neutral-800 px-1.5 " +
        "py-0.5 text-[9px] tabular-nums text-neutral-500",
        "0"
    ), {
        id: "totalVideos"
    }
);

append(
    resultsTitleWrapper,
    resultsTitle,
    totalVideos
);

const clearResults = attr(
    el(
        "button",
        "text-[10px] text-neutral-500 transition hover:text-white",
        "Bersihkan"
    ), {
        id: "clearResults",
        type: "button"
    }
);

append(
    resultsHeader,
    resultsTitleWrapper,
    clearResults
);

const results = attr(
    el(
        "div",
        "flex flex-col gap-1.5"
    ), {
        id: "results"
    }
);

append(
    resultsSection,
    resultsHeader,
    results
);


const footer = el(
    "footer",
    "mt-5 border-t border-neutral-800"
);

const footerContent = el(
    "div",
    "divide-y divide-neutral-800"
);

const createFooterLink = (
    href,
    iconName,
    label
) => {
    const link = attr(
        el(
            "a",
            "group flex items-center justify-between " +
            "py-2 text-[10px] text-neutral-500 " +
            "transition hover:text-white"
        ), {
            href,
            target: "_blank",
            rel: "noopener noreferrer"
        }
    );

    const labelWrapper = el(
        "span",
        "flex items-center gap-2"
    );

    append(
        labelWrapper,
        lucide(
            iconName,
            "h-3.5 w-3.5 text-neutral-600 " +
            "transition group-hover:text-neutral-300"
        ),
        document.createTextNode(label)
    );

    append(
        link,
        labelWrapper,
        lucide(
            "arrow-up-right",
            "h-3 w-3 text-neutral-600 " +
            "transition group-hover:text-white"
        )
    );

    return link;
};

append(
    footerContent,
    createFooterLink(
        "https://saweria.co/Antonthomz",
        "heart-handshake",
        "Dukung pengembangan"
    ),
    createFooterLink(
        "https://wa.me/6283122054460",
        "bug",
        "Laporkan masalah"
    )
);

footer.appendChild(footerContent);


const playerModal = attr(
    el(
        "div",
        "fixed inset-0 z-50 hidden items-center " +
        "justify-center bg-black/90 p-3 backdrop-blur-md"
    ), {
        id: "playerModal"
    }
);

const playerBox = el(
    "div",
    "w-full max-w-[580px] overflow-hidden " +
    "rounded-xl border border-neutral-800 " +
    "bg-[#0d0d0d] shadow-2xl"
);

const playerHeader = el(
    "div",
    "flex items-center justify-between " +
    "border-b border-neutral-800 px-3 py-2.5"
);

const playerInfo = el(
    "div",
    "min-w-0"
);

const playerTitle = attr(
    el(
        "p",
        "truncate text-[11px] font-medium text-neutral-200",
        "Pratinjau video"
    ), {
        id: "playerTitle"
    }
);

const playerSubtitle = el(
    "p",
    "mt-0.5 text-[9px] text-neutral-600",
    "Mode pratinjau"
);

append(
    playerInfo,
    playerTitle,
    playerSubtitle
);

const closePlayer = attr(
    el(
        "button",
        "flex h-7 w-7 shrink-0 items-center justify-center " +
        "rounded-md border border-neutral-800 text-neutral-400 " +
        "transition hover:bg-neutral-800 hover:text-white"
    ), {
        id: "closePlayer",
        type: "button",
        "aria-label": "Tutup pemutar"
    }
);

closePlayer.appendChild(
    lucide(
        "x",
        "h-3.5 w-3.5"
    )
);

append(
    playerHeader,
    playerInfo,
    closePlayer
);

const videoPlayer = attr(
    el(
        "video",
        "aspect-video max-h-[65vh] w-full bg-black"
    ), {
        id: "videoPlayer",
        controls: "",
        playsinline: "",
        preload: "metadata"
    }
);

const playerFooter = el(
    "div",
    "flex items-start gap-2.5 " +
    "border-t border-neutral-800 px-3 py-3"
);

const playerFooterContent = el("div");

const playerFooterTitle = el(
    "p",
    "text-[10px] font-medium text-neutral-300",
    "Ini hanya pratinjau video."
);

const playerFooterDescription = el(
    "p",
    "mt-1 text-[10px] leading-[1.7] text-neutral-500",
    "Pratinjau hanya menampilkan sebagian " +
    "durasi video. Untuk mendapatkan durasi " +
    "lengkap, tutup pemutar lalu tekan tombol unduh."
);

append(
    playerFooterContent,
    playerFooterTitle,
    playerFooterDescription
);

append(
    playerFooter,
    lucide(
        "info",
        "mt-0.5 h-3.5 w-3.5 shrink-0 text-neutral-400"
    ),
    playerFooterContent
);

append(
    playerBox,
    playerHeader,
    videoPlayer,
    playerFooter
);

playerModal.appendChild(playerBox);

const toastContainer = attr(
    el(
        "div",
        "fixed bottom-4 left-1/2 z-[60] hidden -translate-x-1/2"
    ), {
        id: "toastContainer"
    }
);

const toastElement = attr(
    el(
        "div",
        "rounded-lg border border-neutral-700 " +
        "bg-[#111] px-3 py-2 text-[10px] " +
        "text-neutral-200 shadow-xl"
    ), {
        id: "toast"
    }
);

toastContainer.appendChild(toastElement);

append(
    mainContent,
    header,
    form,
    resultsSection
);

append(
    main,
    mainContent,
    footer
);

append(
    fragment,
    main,
    playerModal,
    toastContainer
);

app.replaceChildren(fragment);