/**
 * A stick figure running, drawn in lines with the text colour: two poses
 * that alternate while live (styles.css, .stick-runner). Still and dim when
 * not live or for people who ask for less motion.
 */
export default function StickRunner({ running = true, size = 14, label }) {
  return (
    <svg className={`stick-runner ${running ? 'on' : ''}`} width={size} height={size} viewBox="0 0 16 16" role="img" aria-label={label}
      fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="10" cy="2.6" r="1.6" />
      <g className="pose a">
        <path d="M9.4 4.6 7.6 9" />
        <path d="M9 5.6 11.6 7.4 13.4 6.2" />
        <path d="M9 5.6 6.4 6.6 5 8.6" />
        <path d="M7.6 9 10 11.2 9.4 14.4" />
        <path d="M7.6 9 5.6 11.6 2.6 11.8" />
      </g>
      <g className="pose b">
        <path d="M9.4 4.6 7.8 9" />
        <path d="M9.1 5.6 7.4 7.8 8.2 9.6" />
        <path d="M9.1 5.6 11 7.2 12.6 6.6" />
        <path d="M7.8 9 7.4 12 5.4 14.2" />
        <path d="M7.8 9 10.4 10.8 11.4 13.6" />
      </g>
    </svg>
  );
}
