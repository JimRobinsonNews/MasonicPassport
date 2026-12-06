<?php
// Forwards gascottishrite.org/passport/* to the Masonic Passport Node app.
// Put this file and .htaccess in public_html/passport/. Edit $ORIGIN if the app's address changes.
$ORIGIN = 'https://jimr76.sg-host.com';
$PUBLIC_HOST = $_SERVER['HTTP_HOST'];

$uri = $_SERVER['REQUEST_URI'];
if (!preg_match('#^/passport(/|\?|$)#', $uri)) { http_response_code(404); exit('Not found'); }

$skip = ['host','connection','content-length','accept-encoding','x-forwarded-for','x-forwarded-proto','x-forwarded-host','transfer-encoding','expect','te','upgrade','origin'];
$headers = [];
foreach (getallheaders() as $k => $v) { if (!in_array(strtolower($k), $skip, true)) $headers[] = "$k: $v"; }
// Same-site requests: present the browser Origin as the app's own origin so its CSRF check passes. Other origins pass through and are refused.
$o = $_SERVER['HTTP_ORIGIN'] ?? '';
if ($o !== '') $headers[] = 'Origin: ' . (parse_url($o, PHP_URL_HOST) === $PUBLIC_HOST ? $ORIGIN : $o);
$headers[] = 'X-Forwarded-For: ' . $_SERVER['REMOTE_ADDR'];
$headers[] = 'X-Forwarded-Proto: https';
$headers[] = 'X-Forwarded-Host: ' . $PUBLIC_HOST;

$ch = curl_init($ORIGIN . $uri);
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST  => $_SERVER['REQUEST_METHOD'],
  CURLOPT_HTTPHEADER     => $headers,
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_HEADER         => true,
  CURLOPT_FOLLOWLOCATION => false,
  CURLOPT_CONNECTTIMEOUT => 10,
  CURLOPT_TIMEOUT        => 90,
  CURLOPT_ENCODING       => '',            // let curl decode gzip so we can re-serve plain bytes
]);
$body = file_get_contents('php://input');
if ($body !== '' && $body !== false) curl_setopt($ch, CURLOPT_POSTFIELDS, $body);

$resp = curl_exec($ch);
if ($resp === false) { http_response_code(502); header('Content-Type: text/plain'); exit('The passport is unavailable right now. Please try again shortly.'); }
$hsize = curl_getinfo($ch, CURLINFO_HEADER_SIZE);
$status = curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
curl_close($ch);

http_response_code($status);
$drop = ['transfer-encoding','content-length','content-encoding','connection','keep-alive','server','date','x-proxy-cache','x-proxy-cache-info','host-header','set-cookie'];
foreach (explode("\r\n", substr($resp, 0, $hsize)) as $line) {
  if (strpos($line, ':') === false) continue;
  [$name, $value] = explode(':', $line, 2);
  $l = strtolower(trim($name));
  if ($l === 'set-cookie') { header('Set-Cookie: ' . trim($value), false); continue; }
  if (in_array($l, $drop, true)) continue;
  header(trim($name) . ': ' . trim($value));
}
header('Cache-Control: ' . (preg_match('#^/passport/api/#', $uri) ? 'no-store' : 'no-cache'));
echo substr($resp, $hsize);
