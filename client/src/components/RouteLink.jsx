export default function RouteLink({ to, ...props }) {
  return <a href={to} {...props}/>;
}
