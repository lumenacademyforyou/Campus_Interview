/**
 * Synthetic demo questions, written for this repo. They are NOT the confidential sample papers or keys (spec §0):
 * the real samples arrive only through the console's question import. The seed loads this set twice: once tagged
 * campus_sample for the practice papers, once as a clearly labelled demo live bank so a drive can run end to end.
 */
import type { ImportRow } from '../src/services/papers.ts';

type T = 'MCQ' | 'MSQ' | 'NUM';
const TECH = 'CAMPUS_TECH';
const MKT = 'CAMPUS_MKT';
const BOTH = 'CAMPUS_TECH;CAMPUS_MKT';
const PASSAGE = {
  ref: 'comm-remote-work',
  title: 'Remote work',
  body: 'Many companies now let employees work from home on some days. Supporters say it saves commuting time and lets people focus. Critics worry that new employees learn less when they cannot watch experienced colleagues at work. Several firms have settled on a hybrid model: teams meet in the office on fixed days for planning and mentoring, and work from home on the others.',
};

const rows: ImportRow[] = [];
function q(targets: string, section: string, topic: string, type: T, stem: string, options: string[], answer: string, solution = '', passage = false) {
  const [a, b, c, d, e] = options;
  rows.push({
    ref: `demo-${rows.length + 1}`, exam_targets: targets, section_id: section, topic, type, stem,
    option_a: a, option_b: b, option_c: c, option_d: d, option_e: e, answer, solution,
    ...(passage ? { passage_ref: PASSAGE.ref, passage_title: PASSAGE.title, passage_body: PASSAGE.body } : {}),
  });
}
const sd = (topic: string, type: T, stem: string, options: string[], answer: string, solution?: string) => q(TECH, 'system_design', topic, type, stem, options, answer, solution);
const py = (topic: string, type: T, stem: string, options: string[], answer: string, solution?: string) => q(TECH, 'prog_python', topic, type, stem, options, answer, solution);
const jv = (topic: string, type: T, stem: string, options: string[], answer: string, solution?: string) => q(TECH, 'prog_java', topic, type, stem, options, answer, solution);
const dbs = (topic: string, type: T, stem: string, options: string[], answer: string, solution?: string) => q(TECH, 'db_os_ds', topic, type, stem, options, answer, solution);
const cm = (topic: string, type: T, stem: string, options: string[], answer: string, solution?: string, passage = false) => q(BOTH, 'communication', topic, type, stem, options, answer, solution, passage);
const mp = (topic: string, type: T, stem: string, options: string[], answer: string, solution?: string) => q(MKT, 'marketing_plan_pm', topic, type, stem, options, answer, solution);
const dp = (topic: string, type: T, stem: string, options: string[], answer: string, solution?: string) => q(MKT, 'digital_principles_people', topic, type, stem, options, answer, solution);

// ---- Section A: System Design (19 MCQ, 6 MSQ, 5 NUM) ----
sd('Caching', 'MCQ', 'Which cache eviction policy removes the item that has gone unused for the longest time?', ['FIFO', 'LRU', 'LFU', 'MRU'], 'B', 'LRU evicts the least recently used entry.');
sd('Load balancing', 'MCQ', 'A load balancer that sends each request to the server with the fewest open connections uses which algorithm?', ['Round robin', 'Least connections', 'IP hash', 'Random'], 'B');
sd('Consistency and CAP', 'MCQ', 'Under the CAP theorem, during a network partition a distributed system must choose between:', ['Consistency and availability', 'Latency and throughput', 'Durability and isolation', 'Scalability and cost'], 'A');
sd('CDN', 'MCQ', 'What is the main purpose of a CDN?', ['Store the primary copy of user data', 'Serve content from servers close to users', 'Run database migrations', 'Encrypt traffic between microservices'], 'B');
sd('Queues and pub/sub', 'MCQ', 'In a message queue, what does a dead-letter queue hold?', ['Messages that could not be processed after retries', 'Messages waiting for their first delivery', 'Messages that were acknowledged', 'Messages sent by administrators'], 'A');
sd('Databases', 'MCQ', "Splitting a large table's rows across several database servers by a key is called:", ['Replication', 'Sharding', 'Normalisation', 'Indexing'], 'B');
sd('Databases', 'MCQ', 'Read replicas mainly help a system to:', ['Scale write throughput', 'Scale read throughput', 'Enforce foreign keys', 'Reduce storage cost'], 'B');
sd('Scalability', 'MCQ', 'Adding more machines to share the load is called:', ['Vertical scaling', 'Horizontal scaling', 'Diagonal scaling', 'Static scaling'], 'B');
sd('Reliability', 'MCQ', 'The circuit breaker pattern is used to:', ['Encrypt requests', 'Stop calling a failing dependency for a while so it can recover', 'Balance load across regions', 'Compress responses'], 'B');
sd('Reliability', 'MCQ', 'A single point of failure is:', ['A component whose failure stops the whole system', 'The first server to receive traffic', 'A failure that happens only once', 'A database with one index'], 'A');
sd('APIs and gateways', 'MCQ', 'Which HTTP method is idempotent and replaces a resource entirely?', ['POST', 'PUT', 'PATCH', 'CONNECT'], 'B');
sd('APIs and gateways', 'MCQ', 'An API gateway commonly provides:', ['Rate limiting and authentication at a single entry point', 'Disk defragmentation', 'Database replication', 'Front-end rendering'], 'A');
sd('Consistency and CAP', 'MCQ', 'Eventual consistency means:', ['Reads always return the latest write', 'If writes stop, all replicas converge to the same value', 'Writes are rejected during partitions', 'Data is never replicated'], 'B');
sd('Real-time protocols', 'MCQ', 'Which protocol gives full-duplex communication between a browser and a server over one TCP connection?', ['WebSocket', 'SMTP', 'FTP', 'SNMP'], 'A');
sd('Caching', 'MCQ', 'In a cache-aside strategy, who loads data into the cache after a miss?', ['The database, automatically', 'The application', 'The CDN', 'The load balancer'], 'B');
sd('Queues and pub/sub', 'MCQ', 'In publish/subscribe messaging:', ['Each message goes to exactly one consumer', 'Publishers send to a topic and every subscriber gets a copy', 'Consumers poll the publisher directly', 'Messages live only in the publisher’s memory'], 'B');
sd('Databases', 'MCQ', 'Which kind of database suits highly connected data such as a social graph best?', ['Graph database', 'Key-value store', 'Columnar warehouse', 'Time-series database'], 'A');
sd('Scalability', 'MCQ', 'Stateless application servers make horizontal scaling easier because:', ['They need no database', 'Any server can handle any request', 'They never crash', 'They use less memory'], 'B');
sd('Load balancing', 'MCQ', 'With sticky sessions, a load balancer:', ["Sends a client's requests to the same server", 'Rejects idle clients', 'Caches every response', 'Uses only one server'], 'A');
sd('CDN', 'MSQ', 'Which are valid reasons to use a CDN?', ['Serve static files from locations near users', 'Guarantee ACID transactions', 'Faster page loads for a global audience', 'Reduce load on the origin server'], 'A,C,D');
sd('Reliability', 'MSQ', 'Which techniques improve availability?', ['Redundant instances across zones', 'Health checks with automatic failover', 'Keeping all data on one disk', 'Removing monitoring to save cost'], 'A,B');
sd('Queues and pub/sub', 'MSQ', 'Which are benefits of a message queue between two services?', ['It absorbs traffic spikes', 'It decouples producer and consumer', 'It guarantees zero latency', 'It lets the consumer retry failed work'], 'A,B,D');
sd('Databases', 'MSQ', 'Which are common ways to scale a relational database?', ['Read replicas', 'Sharding', 'Caching hot queries', 'Dropping all indexes'], 'A,B,C');
sd('APIs and gateways', 'MSQ', 'Which HTTP status codes signal a client error?', ['400', '404', '429', '503'], 'A,B,C');
sd('APIs and gateways', 'MSQ', 'Which algorithms are commonly used for rate limiting?', ['Token bucket', 'Leaky bucket', 'Fixed window counter', 'Binary search'], 'A,B,C');
sd('Capacity estimation', 'NUM', 'A service receives 4,320,000 requests a day, spread evenly. How many requests per second is that on average?', [], '50', '4,320,000 / 86,400 s = 50');
sd('Reliability', 'NUM', 'Two independent servers each have 99% availability. The system works if at least one is up. What is the system availability, in percent?', [], '99.99', '1 − 0.01 × 0.01 = 0.9999');
sd('Capacity estimation', 'NUM', '2 million users each upload 5 photos of 2 MB a day. How many terabytes is that per day? (1 TB = 1,000,000 MB)', [], '20', '2,000,000 × 5 × 2 MB = 20,000,000 MB = 20 TB');
sd('Reliability', 'NUM', 'A service promises 99.95% availability over a 30-day month. At most how many minutes may it be down that month?', [], '21.5-21.7', '30 × 24 × 60 = 43,200 min; 0.05% of that is 21.6');
sd('Caching', 'NUM', 'A cache hit takes 1 ms and a miss takes 11 ms. With a 90% hit ratio, what is the average latency in ms?', [], '2', '0.9 × 1 + 0.1 × 11 = 2');

// ---- Section B1: Python (6, 2, 2) ----
py('Types and built-ins', 'MCQ', 'What does print(type([]) is list) print?', ['True', 'False', 'list', 'An error'], 'A');
py('Strings and slicing', 'MCQ', 'What does "hello"[1:4] evaluate to?', ["'hel'", "'ell'", "'ello'", "'hell'"], 'B');
py('Collections', 'MCQ', 'Which of these built-in types is immutable?', ['list', 'dict', 'set', 'tuple'], 'D');
py('Operators', 'MCQ', 'What is the result of 7 // 2 in Python 3?', ['3.5', '3', '4', '3.0'], 'B');
py('Comprehensions', 'MCQ', 'What does [x * x for x in range(4)] produce?', ['[1, 4, 9, 16]', '[0, 1, 4, 9]', '[0, 1, 4, 9, 16]', '[1, 2, 3, 4]'], 'B');
py('OOP', 'MCQ', 'In a Python class, what is the conventional name of the first parameter of an instance method?', ['this', 'self', 'cls', 'obj'], 'B');
py('Collections', 'MSQ', 'Which create an empty dictionary?', ['{}', 'dict()', '[]', 'set()'], 'A,B');
py('OOP', 'MSQ', 'Which statements about Python classes are true?', ['A class can inherit from more than one class', '__init__ runs when an object is created', 'Methods are declared with the keyword function', 'super() calls a method of a parent class'], 'A,B,D');
py('Collections', 'NUM', 'What is the value of len({1, 2, 2, 3, 3, 3})?', [], '3', 'A set keeps unique values: {1, 2, 3}');
py('Types and built-ins', 'NUM', 'What does sum(range(1, 11)) return?', [], '55');

// ---- Section B2: Java (6, 2, 2) ----
jv('Program structure', 'MCQ', 'Which method is the entry point of a standalone Java application?', ['start()', 'main(String[] args)', 'run()', 'init()'], 'B');
jv('Types', 'MCQ', 'What is the size of an int in Java?', ['16 bits', '32 bits', '64 bits', 'It depends on the platform'], 'B');
jv('Interfaces and inheritance', 'MCQ', 'Which keyword makes a class inherit from another class?', ['implements', 'extends', 'inherits', 'super'], 'B');
jv('Strings', 'MCQ', 'Which is true of Java String objects?', ['They are mutable', 'They are immutable', 'They are primitive types', 'They cannot be compared'], 'B');
jv('Collections', 'MCQ', 'Which collection does not allow duplicate elements?', ['ArrayList', 'LinkedList', 'HashSet', 'Vector'], 'C');
jv('Operators', 'MCQ', 'What is printed? int x = 5; System.out.println(x++ + ++x);', ['10', '11', '12', '13'], 'C', 'x++ gives 5 (x becomes 6), ++x gives 7: 5 + 7 = 12');
jv('Interfaces and inheritance', 'MSQ', 'Which are true of Java interfaces (Java 8 and later)?', ['A class can implement several interfaces', 'Interfaces can have default methods', 'Interfaces can have constructors', 'Interface fields are implicitly public static final'], 'A,B,D');
jv('Types', 'MSQ', 'Which are primitive types in Java?', ['int', 'boolean', 'String', 'double'], 'A,B,D');
jv('Operators', 'NUM', 'What is the value of 17 % 5 in Java?', [], '2');
jv('Control flow', 'NUM', 'How many times does this loop body run? for (int i = 0; i < 10; i += 3) { }', [], '4', 'i = 0, 3, 6, 9');

// ---- Section C: DB, OS, DS (7, 2, 1) ----
dbs('SQL clauses', 'MCQ', 'Which SQL clause filters groups after aggregation?', ['WHERE', 'HAVING', 'ORDER BY', 'GROUP BY'], 'B');
dbs('Joins', 'MCQ', 'A LEFT JOIN returns:', ['Only matching rows', 'Every row of the left table and the matching rows of the right', 'Every row of both tables', 'Only rows that do not match'], 'B');
dbs('Keys', 'MCQ', 'A primary key:', ['Can contain NULL', 'Uniquely identifies each row', 'Must be a string', 'Can repeat'], 'B');
dbs('Normalisation', 'MCQ', 'A table in second normal form has no:', ['Partial dependency on a composite key', 'Primary key', 'Foreign keys', 'Indexes'], 'A');
dbs('Deadlock', 'MCQ', 'Which is NOT one of the four conditions for deadlock?', ['Mutual exclusion', 'Hold and wait', 'Preemption', 'Circular wait'], 'C', 'The condition is "no preemption".');
dbs('Searching', 'MCQ', 'What is the worst-case time complexity of binary search on a sorted array of n elements?', ['O(n)', 'O(log n)', 'O(n log n)', 'O(1)'], 'B');
dbs('Linear structures', 'MCQ', 'Which data structure works last in, first out?', ['Queue', 'Stack', 'Heap', 'Linked list'], 'B');
dbs('ACID', 'MSQ', 'Which are ACID properties of a transaction?', ['Atomicity', 'Isolation', 'Durability', 'Availability'], 'A,B,C');
dbs('Scheduling', 'MSQ', 'Which are CPU scheduling algorithms?', ['Round robin', 'Shortest job first', 'First come, first served', 'Binary search'], 'A,B,C');
dbs('Joins', 'NUM', 'One table has 3 rows and another has 4. How many rows does their CROSS JOIN return?', [], '12');

// ---- Communication (15, 3, 2), shared by both tracks ----
cm('Grammar', 'MCQ', 'Choose the correct sentence.', ["She don't like coffee.", "She doesn't like coffee.", 'She not like coffee.', "She doesn't likes coffee."], 'B');
cm('Vocabulary', 'MCQ', 'Choose the word closest in meaning to "concise".', ['Brief', 'Lengthy', 'Confusing', 'Careless'], 'A');
cm('Vocabulary', 'MCQ', 'Choose the opposite of "expand".', ['Enlarge', 'Contract', 'Extend', 'Increase'], 'B');
cm('Punctuation', 'MCQ', 'Which sentence is punctuated correctly?', ['Its raining outside.', "It's raining outside.", "Its' raining outside.", 'It,s raining outside.'], 'B');
cm('Business email', 'MCQ', 'Which is the best subject line for a leave request?', ['Hi', 'Leave request: 12–13 March', 'URGENT!!!', 'Need something'], 'B');
cm('Idioms', 'MCQ', '"To hit the nail on the head" means:', ['To hurt yourself', 'To describe exactly what is causing a problem', 'To work as a carpenter', 'To make a mistake'], 'B');
cm('Interview skills', 'MCQ', 'Asked about a weakness in an interview, the best approach is to:', ['Say you have none', 'Name a real weakness and how you are improving it', 'Criticise your previous team', 'Change the subject'], 'B');
cm('Grammar', 'MCQ', 'Fill in the blank: "Neither the manager nor the employees ___ aware of the change."', ['was', 'were', 'is', 'be'], 'B', 'With neither/nor the verb agrees with the nearer subject, "employees".');
cm('Listening', 'MCQ', 'Active listening includes:', ['Interrupting to share your view', 'Paraphrasing what the speaker said to check understanding', 'Checking your phone', 'Planning your reply while they speak'], 'B');
cm('Business email', 'MCQ', 'Which closing suits a formal email best?', ['Cheers mate', 'Regards', 'Bye bye', 'Later'], 'B');
cm('Grammar', 'MCQ', 'Choose the correct word: "I have been working here ___ 2022."', ['for', 'since', 'from', 'by'], 'B');
cm('Vocabulary', 'MCQ', 'Choose the correctly spelt word.', ['Accomodate', 'Accommodate', 'Acommodate', 'Acomodate'], 'B');
cm('Reading comprehension', 'MCQ', 'According to the passage, what is one benefit of working from home?', ['Less time spent commuting', 'Higher salaries', 'More meetings', 'Free equipment'], 'A', '', true);
cm('Reading comprehension', 'MCQ', 'What concern do critics raise?', ['Offices are too expensive', 'New employees may learn less', 'Homes are too noisy', 'Managers will work longer hours'], 'B', '', true);
cm('Reading comprehension', 'MCQ', 'What does the hybrid model in the passage involve?', ['Working from home every day', 'Fixed office days for planning and mentoring', 'Closing all offices', 'Hiring only experienced staff'], 'B', '', true);
cm('Grammar', 'MSQ', 'Which sentences are grammatically correct?', ['He has gone to the market.', 'They was late yesterday.', 'We were waiting for an hour.', 'She go to college daily.'], 'A,C');
cm('Business email', 'MSQ', 'Which are good practices in a professional email?', ['A clear subject line', 'Writing the whole email in capitals', 'Keeping it concise', 'Proofreading before sending'], 'A,C,D');
cm('Interview skills', 'MSQ', 'Which are good things to do in a job interview?', ['Research the company beforehand', 'Arrive on time', 'Speak badly of past employers', 'Ask thoughtful questions at the end'], 'A,B,D');
cm('Vocabulary', 'NUM', 'How many words are misspelt in: "The comittee recieved the report on Wensday and approved it."?', [], '3', 'comittee, recieved, Wensday');
cm('Vocabulary', 'NUM', 'How many syllables are in the word "communication"?', [], '5', 'com-mu-ni-ca-tion');

// ---- Marketing A: Marketing Plan and PM (20, 4, 6) ----
mp('Marketing mix', 'MCQ', 'The 4Ps of marketing are:', ['Product, Price, Place, Promotion', 'People, Process, Proof, Price', 'Plan, Price, Profit, People', 'Product, Profit, Place, Partners'], 'A');
mp('STP', 'MCQ', 'STP stands for:', ['Sales, Targeting, Pricing', 'Segmentation, Targeting, Positioning', 'Strategy, Tactics, Planning', 'Segmentation, Testing, Promotion'], 'B');
mp('PLC', 'MCQ', 'In which product life cycle stage do sales grow fastest?', ['Introduction', 'Growth', 'Maturity', 'Decline'], 'B');
mp('BCG', 'MCQ', 'In the BCG matrix, a product with high market share in a low-growth market is a:', ['Star', 'Question mark', 'Cash cow', 'Dog'], 'C');
mp('Pricing', 'MCQ', 'Setting a low initial price to win market share quickly is called:', ['Price skimming', 'Penetration pricing', 'Premium pricing', 'Cost-plus pricing'], 'B');
mp('Pricing', 'MCQ', 'Charging a high price for a new product and lowering it over time is:', ['Price skimming', 'Penetration pricing', 'Psychological pricing', 'Bundle pricing'], 'A');
mp('Unit economics', 'MCQ', 'CAC stands for:', ['Customer acquisition cost', 'Cost after commission', 'Customer annual contribution', 'Channel allocation cost'], 'A');
mp('Unit economics', 'MCQ', 'LTV measures:', ['The cost to acquire a customer', 'The revenue or margin expected from a customer over the whole relationship', 'The number of leads in a month', 'The time to launch a product'], 'B');
mp('Funnel', 'MCQ', 'In the AIDA model the letters stand for:', ['Awareness, Interest, Desire, Action', 'Attention, Interest, Decision, Advocacy', 'Analysis, Insight, Design, Action', 'Awareness, Intent, Demand, Acquisition'], 'A');
mp('GTM', 'MCQ', 'A go-to-market strategy mainly defines:', ['How a product will reach and win its target customers', 'The accounting policy', 'Office locations', 'The engineering hiring plan'], 'A');
mp('TAM', 'MCQ', 'TAM stands for:', ['Total addressable market', 'Target audience metric', 'Total acquisition margin', 'Trade and marketing'], 'A');
mp('MVP', 'MCQ', 'A minimum viable product is:', ['The cheapest product in the range', 'The smallest version that lets you learn from real users', 'A product with every planned feature', 'A prototype never shown to customers'], 'B');
mp('Prioritisation', 'MCQ', 'In MoSCoW prioritisation, "W" stands for:', ['Want', "Won't have (this time)", 'Weighted', 'Worth'], 'B');
mp('SMART goals', 'MCQ', 'In SMART goals, "M" stands for:', ['Motivating', 'Measurable', 'Marketable', 'Managed'], 'B');
mp('Positioning', 'MCQ', 'A positioning statement describes:', ['How target customers should see the product compared with competitors', "The product's shelf location", 'The organisation chart', 'The legal entity'], 'A');
mp('Personas', 'MCQ', 'A buyer persona is:', ["A real customer's personal data", 'A semi-fictional profile of a typical target customer', 'A sales target', 'A brand logo'], 'B');
mp('Segmentation', 'MCQ', 'Dividing a market by age, income and gender is:', ['Geographic segmentation', 'Demographic segmentation', 'Behavioural segmentation', 'Psychographic segmentation'], 'B');
mp('KPIs', 'MCQ', 'Which is a KPI for customer retention?', ['Churn rate', 'Cost of goods sold', 'Page load time', 'Number of employees'], 'A');
mp('Competitive response', 'MCQ', 'When a competitor cuts prices, responding by adding value instead of matching the cut is:', ['Starting a price war', 'Differentiating', 'Exiting the market', 'Harvesting'], 'B');
mp('PLC', 'MCQ', 'Which strategy is most typical in the decline stage?', ['Heavy launch advertising', 'Harvesting or discontinuing the product', 'Aggressively expanding distribution', 'Penetration pricing'], 'B');
mp('Marketing mix', 'MSQ', 'Which are added to the 4Ps in the 7Ps for services?', ['People', 'Process', 'Physical evidence', 'Profit'], 'A,B,C');
mp('Segmentation', 'MSQ', 'Which are valid bases for market segmentation?', ['Geographic', 'Demographic', 'Behavioural', 'Alphabetical'], 'A,B,C');
mp('Funnel', 'MSQ', 'Which metrics belong to a marketing funnel?', ['Impressions', 'Click-through rate', 'Conversion rate', 'Office rent'], 'A,B,C');
mp('Unit economics', 'MSQ', 'Which actions usually reduce CAC?', ['Improving conversion rates', 'Increasing referrals', 'Doubling spend on a poorly performing channel', 'Better targeting'], 'A,B,D');
mp('Unit economics', 'NUM', 'Fixed costs are ₹2,00,000. Price is ₹500 a unit and variable cost ₹300 a unit. How many units must be sold to break even?', [], '1000', '2,00,000 / (500 − 300) = 1,000');
mp('Unit economics', 'NUM', 'A customer pays ₹1,000 a month at a 40% gross margin and stays 15 months on average. What is the LTV in ₹ (on margin)?', [], '6000', '1,000 × 0.4 × 15');
mp('Unit economics', 'NUM', 'LTV is ₹9,000 and CAC is ₹3,000. What is the LTV:CAC ratio (the number x in x:1)?', [], '3');
mp('KPIs', 'NUM', 'Company sales are ₹50 crore in a ₹400 crore market. What is the market share in percent?', [], '12.5');
mp('Funnel', 'NUM', '2,000 visitors led to 50 purchases. What is the conversion rate in percent?', [], '2.5');
mp('TAM', 'NUM', '5 million potential customers each spend ₹2,400 a year. What is the TAM in ₹ crore? (1 crore = 1,00,00,000)', [], '1200', '5,000,000 × 2,400 = ₹1,200 crore');

// ---- Marketing B: Digital, principles, materials, negotiation, people (12, 6, 2) ----
dp('SEO/SEM', 'MCQ', 'SEO mainly aims to:', ['Increase organic visibility in search results', 'Buy ads on search engines', 'Send bulk emails', 'Design logos'], 'A');
dp('SEO/SEM', 'MCQ', 'Which is a paid search activity?', ['Writing blog posts', 'Pay-per-click ads on a search engine', 'Improving page speed', 'Earning backlinks'], 'B');
dp('Paid metrics', 'MCQ', 'CTR is calculated as:', ['Clicks ÷ impressions', 'Impressions ÷ clicks', 'Cost ÷ clicks', 'Conversions ÷ cost'], 'A');
dp('VFX and SFX', 'MCQ', 'In a promotional video, SFX means:', ['Sound effects', 'Visual special effects only', 'Subtitles', 'Script format'], 'A');
dp('Marketing concept', 'MCQ', 'The marketing concept says a firm succeeds by:', ['Making whatever it can produce efficiently', 'Understanding and meeting customer needs better than competitors', 'Selling hard regardless of needs', 'Only lowering prices'], 'B');
dp('USP', 'MCQ', 'A USP is:', ['A unique selling proposition that sets a product apart', 'A universal sales price', 'A user support portal', 'A unit of shipping'], 'A');
dp('Brand equity', 'MCQ', 'Brand equity is:', ['The value a brand adds beyond the product’s functional benefits', 'The number of shares in a company', 'The cost of a logo', "The brand's office assets"], 'A');
dp('PESTLE', 'MCQ', 'The "L" in PESTLE stands for:', ['Logistical', 'Legal', 'Local', 'Labour'], 'B');
dp('Collateral', 'MCQ', 'Which is an example of marketing collateral?', ['A product brochure', 'An employment contract', 'A tax return', 'A server log'], 'A');
dp('Negotiation', 'MCQ', 'BATNA stands for:', ['Best alternative to a negotiated agreement', 'Basic agreement terms and notes', 'Bargaining at the negotiation', 'Best available trade and net amount'], 'A');
dp('Negotiation', 'MCQ', 'Focusing on interests rather than positions means:', ['Understanding why each side wants something', 'Repeating your demand until the other side gives in', 'Sharing no information', 'Splitting every difference equally'], 'A');
dp('Delegation', 'MCQ', 'Delegation means:', ['Doing every task yourself', 'Giving someone the responsibility and authority for a task', 'Firing under-performers', 'Avoiding decisions'], 'B');
dp('Organic channels', 'MSQ', 'Which are organic (unpaid) marketing channels?', ['SEO content', 'Posts on your own social media page', 'Pay-per-click ads', 'Email newsletters to subscribers'], 'A,B,D');
dp('SEO/SEM', 'MSQ', 'Which can improve a page’s SEO?', ['Relevant, high-quality content', 'Fast page loads', 'Hidden keyword stuffing', 'Descriptive title tags'], 'A,B,D');
dp('Version control', 'MSQ', 'Which are good practices for managing marketing assets?', ['One approved version in a shared library', 'File names with version and date', 'Everyone edits the master file freely', 'Retiring outdated materials'], 'A,B,D');
dp('Negotiation', 'MSQ', 'Which behaviours help a negotiation?', ['Listening actively', 'Preparing your BATNA', 'Making threats early', 'Looking for options that benefit both sides'], 'A,B,D');
dp('Conflict', 'MSQ', 'Which are effective ways to resolve conflict in a team?', ['Address the issue early', 'Focus on the problem, not the person', 'Ignore it until it goes away', 'Agree on clear next steps'], 'A,B,D');
dp('Motivation', 'MSQ', 'Which are intrinsic motivators?', ['Interesting work', 'A sense of achievement', 'A cash bonus', 'Autonomy'], 'A,B,D');
dp('Paid metrics', 'NUM', 'An ad campaign cost ₹12,000 and got 4,800 clicks. What was the cost per click in ₹?', [], '2.5');
dp('Paid metrics', 'NUM', 'An ad had 50,000 impressions and 750 clicks. What is the CTR in percent?', [], '1.5');

export const DEMO_BANK = rows;
