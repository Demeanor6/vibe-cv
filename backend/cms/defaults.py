DEFAULT_BADGE_ROWS = [
    {'label': 'NAME', 'value': 'E. HALDOREN'},
    {'label': 'FOCUS', 'value': 'MOTION DESIGN'},
    {'label': 'TG', 'value': '@HALDOREN.MOTION'},
    {'label': 'EMAIL', 'value': 'HI@HALDOREN.STUDIO'},
]

DEFAULT_RESUME = {
    'name': 'E. Haldoren',
    'role': 'Motion Designer & Interactive Art Director',
    'location': 'Shanghai / Remote',
    'availability': 'Open for 2026 commissions & senior roles',
    'summary': (
        'Focused on motion-driven web experiences, editorial art direction, and '
        'kinetic brand systems. Blending film camera language with real-time web '
        'engineering to build memorable product stories and interactive portfolios.'
    ),
    'email': 'hi@haldoren.studio',
    'wechat': 'haldoren_motion',
    'website': 'haldoren.studio',
    'experience': [
        {
            'period': '2024 — PRESENT',
            'role': 'Independent Motion & Interactive Director',
            'company': 'Haldoren Studio',
            'location': 'Shanghai / Remote',
            'highlights': [
                'Directed interactive launch films and scroll-choreographed web flagships for fashion, archive, and creative tech clients.',
                'Built bespoke Web Animations, video-driven camera transitions, and kinetic typography systems with 60fps desktop & mobile parity.',
            ],
        },
        {
            'period': '2021 — 2024',
            'role': 'Senior Motion Designer',
            'company': 'Atelier Nord Digital',
            'location': 'Berlin / Hybrid',
            'highlights': [
                'Led motion language and interactive prototyping across 14+ international brand launches and digital lookbooks.',
                'Established reusable motion guidelines bridging After Effects, Cinema 4D, and frontend CSS/WebGL teams.',
            ],
        },
        {
            'period': '2019 — 2021',
            'role': 'Visual & Motion Designer',
            'company': 'Kinoform Lab',
            'location': 'Shanghai',
            'highlights': [
                'Crafted title sequences, exhibition visuals, and kinetic identity systems for cultural archives and independent directors.',
            ],
        },
    ],
    'education': [
        {
            'period': '2015 — 2019',
            'degree': 'B.A. in Visual Communication & Motion Design',
            'school': 'Academy of Art & Digital Media',
            'detail': 'Graduated with Honors — Focus on Kinetic Typography & Film Direction',
        },
    ],
    'skills': [
        {
            'category': 'Motion & Film',
            'items': ['Art Direction', 'Cinema 4D', 'After Effects', 'Camera Choreography', 'Kinetic Type'],
        },
        {
            'category': 'Interactive Web',
            'items': ['Vue 3', 'TypeScript', 'Web Animations API', 'CSS Architecture', 'GSAP / Canvas'],
        },
        {
            'category': 'Design Systems',
            'items': ['Editorial Layout', 'Brand Identity', 'Prototyping', 'Figma', 'Responsive Systems'],
        },
    ],
    'awards': [
        {'year': '2026', 'title': 'Site of the Day — Vell Lookbook', 'issuer': 'Awwwards'},
        {'year': '2025', 'title': 'Motion Craft Distinction — Vasari Archive', 'issuer': 'FWA'},
        {'year': '2024', 'title': 'Interactive Portfolio Feature', 'issuer': 'Typewolf & Mindsparkle'},
    ],
}

DEFAULT_SITE_CONFIG = {
    'site_title': 'Haldoren — Motion Design Portfolio & CV',
    'wordmark': 'HALDOREN',
    'handwriting': 'motion-design',
    'scroll_hint': 'scroll into the work',
    'nav_studio': 'my studio',
    'nav_portfolio': 'portfolio',
    'nav_resume': 'resume',
    'nav_admin': 'admin',
    'hero_plate_url': '/media/plate.webp',
    'hero_cutout_url': '/media/cut.webp',
    'badge_image_url': '/media/badge.webp',
    'badge_photo_url': '',
    'case_plate_url': '/media/case-plate.webp',
    'transition_video_url': '/media/transition.mp4',
    'badge_title_line1': 'DESIGNER',
    'badge_title_line2': 'CARD',
    'badge_year': '2026',
    'badge_role': 'ART DIRECTOR // DESIGNER',
    'badge_rows': DEFAULT_BADGE_ROWS,
    'resume': DEFAULT_RESUME,
}

DEFAULT_CASES = [
    {
        'order': 1,
        'title': 'VELL LOOKBOOK',
        'client': 'STUDIO VELL',
        'category': 'E-COMMERCE',
        'year': '2026',
        'desc_key': '// vell lookbook',
        'description': '— a runway lookbook where every look steps forward on scroll and the cart follows along.',
        'video_url': '/media/vell-lookbook.mp4',
        'external_link': '',
    },
    {
        'order': 2,
        'title': 'VASARI SHELF',
        'client': 'VASARI ARCHIVE',
        'category': 'PORTFOLIO',
        'year': '2026',
        'desc_key': '// vasari shelf',
        'description': '— a director’s archive told as a shelf of tapes: pull one out and its story plays.',
        'video_url': '/media/vasari-vhs-hero.mp4',
        'external_link': '',
    },
    {
        'order': 3,
        'title': 'MINA PORTRAIT',
        'client': 'MINA 3D',
        'category': 'PERSONAL SITE',
        'year': '2025',
        'desc_key': '// mina portrait',
        'description': '— a 3D creator’s homepage where the portrait follows your cursor and pulls faces.',
        'video_url': '/media/living-portrait-hero.mp4',
        'external_link': '',
    },
]
