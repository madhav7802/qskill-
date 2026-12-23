export const portfolioData = {
  profile: {
    name: 'Ojasvi Bhardwaj',
    role: 'Software Engineer & Full Stack Developer',
    location: 'India · Open to Full Stack & AI Roles',
    bio: 'I build fast, scalable, and visually polished web applications with modern technologies—specializing in software engineering, backend architecture, Generative AI, and high-performance user experiences.',
    stats: [
      { value: 'Next 16', label: 'React 19 & 3D Web' },
      { value: 'Full Stack', label: 'Node, SQLite & WS' },
      { value: '2026', label: 'QSkill Cohort' },
    ],
    highlights: [
      'Software Engineering, Backend & Generative AI',
      '3D Interactive Web (Three.js, Spline & WebGL)',
      'Security-first REST APIs & Real-Time Systems',
    ],
  },
  skills: [
    { name: 'HTML5, CSS3 & Tailwind v4', category: 'Frontend', level: 94, years: '3 yrs' },
    { name: 'JavaScript (ES2024) & TypeScript', category: 'Frontend', level: 91, years: '3 yrs' },
    { name: 'React 19 & Next.js (App Router)', category: 'Frontend', level: 90, years: '2.5 yrs' },
    { name: 'Three.js, Spline & Motion UI', category: 'Frontend', level: 85, years: '1.5 yrs' },
    { name: 'Node.js & REST API Design', category: 'Backend', level: 89, years: '2.5 yrs' },
    { name: 'SQLite & Relational Schemas', category: 'Database', level: 86, years: '2 yrs' },
    { name: 'WebSockets (RFC 6455) & Auth', category: 'Backend', level: 85, years: '1.5 yrs' },
    { name: 'Generative AI, Testing & Git', category: 'Tools', level: 87, years: '2 yrs' },
  ],
  projects: [
    {
      id: '3d-developer-portfolio',
      title: '3D Interactive Developer Portfolio',
      category: 'Frontend',
      summary: 'Sci-fi inspired 3D portfolio built with Next.js App Router, React 19, Spline interactive Boarding Pass, Three.js CircularGallery, and real-time WebGL simulations.',
      tags: ['Next.js', 'React 19', 'Spline', 'Three.js', 'Tailwind CSS'],
      highlights: [
        'Interactive 3D Boarding Pass connection flow unlocking the Achievements gallery',
        'Custom WebGL FloatingLines, LightPillar, and SplashCursor visual effects',
        'Centralized TypeScript configuration for projects, career, and achievements',
      ],
    },
    {
      id: 'ecommerce-platform',
      title: 'NovaMart E-Commerce Platform',
      category: 'Full Stack',
      summary: 'Complete online storefront with scrypt + JWT authentication, product search and filtering, persistent shopping cart, transactional order checkout, and an admin management dashboard.',
      tags: ['Node.js', 'SQLite', 'REST API', 'Auth & RBAC'],
      highlights: [
        'Role-based access control separating customer and admin workflows',
        'Transactional SQLite order creation with automatic stock validation',
        'Admin dashboard with product CRUD, KPI metrics, and order status tracking',
      ],
    },
    {
      id: 'realtime-chat',
      title: 'PulseChat Collaboration Hub',
      category: 'Real-Time',
      summary: 'WebSocket-powered direct and channel messaging application supporting single-use ticket authentication, live presence indicators, typing alerts, and searchable message history.',
      tags: ['WebSockets', 'Node.js', 'SQLite', 'Presence'],
      highlights: [
        'Custom RFC 6455 WebSocket server with CSWSH origin validation and ticket auth',
        'Live online status, typing indicators, read receipts, and message deletion',
        'Direct messages and multi-member collaboration channels',
      ],
    },
  ],
  experience: [
    {
      period: 'Dec 2026 – Jan 2027',
      title: 'Full Stack Development Intern',
      organization: 'QSkill Internship Program',
      description: 'Engineered responsive frontend applications, hardened Node.js REST APIs with rate limiting and strict CSP, relational SQLite databases, and real-time WebSocket communication.',
    },
    {
      period: '2026',
      title: 'AMD Hackathon & AI Systems Builder',
      organization: 'AI Agents / GPU Optimization / Cloud',
      description: 'Built AI agent workflows and high-performance full-stack prototypes focused on GPU optimization, cloud deployment, and interactive 3D developer tooling.',
    },
  ],
  education: [
    {
      period: 'Ongoing',
      title: 'Computer Science & Software Engineering',
      organization: 'Full Stack, Systems & Generative AI Focus',
      description: 'Core focus on Data Structures, Database Management Systems, Computer Networks, Backend Architecture, and Modern Web Engineering.',
    },
    {
      period: '2026',
      title: 'QSkill Full Stack Development Track',
      organization: 'Portfolio, E-Commerce & Real-Time WebSockets',
      description: 'Completed end-to-end tested full-stack applications with automated integration suites and security hardening.',
    },
  ],
  contact: [
    {
      label: 'Email',
      value: 'madhavsharmaqy16@gmail.com',
      href: 'mailto:madhavsharmaqy16@gmail.com',
      copyable: true,
    },
    {
      label: 'GitHub',
      value: 'github.com/madhav7802',
      href: 'https://github.com/madhav7802',
      copyable: true,
    },
    {
      label: 'LinkedIn',
      value: 'linkedin.com/in/ojasvi-bhardwaj-b3ba93396',
      href: 'https://linkedin.com/in/ojasvi-bhardwaj-b3ba93396',
      copyable: true,
    },
    {
      label: 'Location',
      value: 'India · Open to Full Stack & AI Roles',
      copyable: false,
    },
  ],
};
