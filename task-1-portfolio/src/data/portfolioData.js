export const portfolioData = {
  profile: {
    name: 'Aarav Mehta',
    role: 'Full Stack Developer & UI Engineer',
    location: 'Bengaluru, India · Open to Remote',
    bio: 'I design and build accessible web applications across the full stack—combining clean responsive interfaces with REST APIs, relational SQLite schemas, and real-time WebSocket communication.',
    stats: [
      { value: '3', label: 'Core Internship Apps' },
      { value: 'Zero', label: 'External Runtime Deps' },
      { value: '2026', label: 'QSkill Cohort' },
    ],
    highlights: [
      'QSkill Full Stack Development Intern (2026)',
      'Security-first API & input validation patterns',
      'Responsive semantic HTML, CSS & modular JS',
    ],
  },
  skills: [
    { name: 'HTML5 & Semantic Markup', category: 'Frontend', level: 95, years: '3 yrs' },
    { name: 'CSS3 / Grid / Flexbox', category: 'Frontend', level: 92, years: '3 yrs' },
    { name: 'JavaScript (ES2024)', category: 'Frontend', level: 90, years: '3 yrs' },
    { name: 'Accessible UI Components', category: 'Frontend', level: 88, years: '2 yrs' },
    { name: 'Node.js & REST APIs', category: 'Backend', level: 88, years: '2.5 yrs' },
    { name: 'SQLite & Relational Data', category: 'Database', level: 85, years: '2 yrs' },
    { name: 'WebSockets (RFC 6455)', category: 'Backend', level: 84, years: '1.5 yrs' },
    { name: 'Automated Testing & Git', category: 'Tools', level: 86, years: '2.5 yrs' },
  ],
  projects: [
    {
      id: 'ecommerce-platform',
      title: 'NovaMart E-Commerce Platform',
      category: 'Full Stack',
      summary: 'Complete online storefront with JWT authentication, product search and filtering, persistent shopping cart, transactional order checkout, and an admin management dashboard.',
      tags: ['Node.js', 'SQLite', 'REST API', 'Auth & RBAC'],
      highlights: [
        'Role-based access control separating customer and admin workflows',
        'Transactional SQLite order creation with stock validation',
        'Admin dashboard with product CRUD and order status tracking',
      ],
    },
    {
      id: 'realtime-chat',
      title: 'PulseChat Collaboration Hub',
      category: 'Real-Time',
      summary: 'WebSocket-powered direct and channel messaging application supporting live presence indicators, typing alerts, read receipts, and searchable message history.',
      tags: ['WebSockets', 'Node.js', 'SQLite', 'Presence'],
      highlights: [
        'Custom RFC 6455 WebSocket server with ticket-based authentication',
        'Live online status, typing indicators, and read receipts',
        'Direct messages and multi-member collaboration channels',
      ],
    },
    {
      id: 'design-system-portfolio',
      title: 'Modular Component Portfolio',
      category: 'Frontend',
      summary: 'Zero-framework responsive portfolio engineered with reusable JavaScript components, accessible dialogs, dynamic filtering, and dark/light theme persistence.',
      tags: ['HTML5', 'CSS3', 'ES Modules', 'Accessibility'],
      highlights: [
        'Keyboard-accessible modal dialogs with focus restoration',
        'Client-side contact form validation with live character counter',
        'Strict Content-Security-Policy with zero inline styles or scripts',
      ],
    },
  ],
  experience: [
    {
      period: 'Dec 2026 – Jan 2027',
      title: 'Full Stack Development Intern',
      organization: 'QSkill Internship Program',
      description: 'Built end-to-end web applications covering responsive UI engineering, RESTful APIs, authentication, SQLite databases, and real-time WebSocket communication.',
    },
    {
      period: 'May 2026 – Aug 2026',
      title: 'Frontend Engineering Intern',
      organization: 'PixelCraft Labs',
      description: 'Developed reusable UI component libraries, refactored responsive layouts for mobile devices, and improved page load efficiency.',
    },
  ],
  education: [
    {
      period: '2023 – 2027',
      title: 'B.Tech in Computer Science & Engineering',
      organization: 'National Institute of Technology',
      description: 'Coursework in Data Structures, Database Management Systems, Computer Networks, Operating Systems, and Web Engineering.',
    },
    {
      period: '2025',
      title: 'Full Stack Web Certification',
      organization: 'Open Web Academy',
      description: 'Completed capstone projects focusing on REST API security, relational schema design, and automated testing.',
    },
  ],
  contact: [
    { label: 'Email', value: 'aarav.mehta.dev@example.com', copyable: true },
    { label: 'Location', value: 'Bengaluru, Karnataka, India', copyable: false },
    { label: 'GitHub', value: 'github.com/madhav7802', copyable: true },
    { label: 'LinkedIn', value: 'linkedin.com/in/aaravmehta-dev', copyable: false },
  ],
};
