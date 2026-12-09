// Titles verified against Valuatum's management page and LinkedIn on 2026-12-02.
// Lauri supplied his current title.
export const TEAM = {
    esa: {
        id: 'esa-makelainen',
        name: 'Esa Mäkeläinen',
        title: 'CEO & Founder',
        linkedin: 'https://fi.linkedin.com/in/esamake',
        photo: { src: '/team/esa-makelainen.jpg' },
    },
    markus: {
        id: 'markus-paivarinta',
        name: 'Markus Päivärinta',
        title: 'Head of Business Operations',
        linkedin: 'https://fi.linkedin.com/in/markus-paivarinta',
        photo: { src: '/team/markus-paivarinta.jpg' },
    },
    lauri: {
        id: 'lauri-hynonen',
        name: 'Lauri Hynönen',
        title: 'Product Engineering Manager',
        linkedin: 'https://www.linkedin.com/in/lauri-hyn%C3%B6nen-18372b22b/',
        photo: {
            src: '/team/lauri-hynonen.jpg',
            source: 'https://luottoriskit.fi/images/authors/lauri-hynonen.jpg',
            page: 'https://luottoriskit.fi/fi/artikkelit/luottoriskin-arviointi/',
        },
    },
    niklas: {
        id: 'niklas-maki',
        name: 'Niklas Mäki',
        title: 'Vice President & CTO',
        linkedin: 'https://fi.linkedin.com/in/niklas-m%C3%A4ki-03bb41168',
        photo: { src: '/team/niklas-maki.jpg' },
    },
} as const
