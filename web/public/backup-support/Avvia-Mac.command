#!/bin/sh
cd "$(dirname "$0")/offline" || { echo "Estrai prima tutto lo ZIP."; exit 1; }
if [ ! -f offline-data.json ] || [ ! -f offline-config.js ] || [ ! -f index.html ]; then
  echo "Backup incompleto. Estrai tutto lo ZIP e riprova."
  exit 1
fi
if ! command -v perl >/dev/null 2>&1; then
  echo "Per avviare questa copia su Mac occorre Perl 5. Consulta LEGGIMI.txt."
  exit 1
fi
exec perl - "$@" <<'PERL'
use strict;
use warnings;
use IO::Socket::INET;
use IO::Select;
$| = 1;
my $listener = IO::Socket::INET->new(LocalAddr=>'127.0.0.1', LocalPort=>0,
    Proto=>'tcp', Listen=>16) or die "Avvio locale non riuscito: $!";
my $host = '127.0.0.1:'.$listener->sockport;
my $url = "http://$host/";
print "Gestionale offline - SOLA CONSULTAZIONE. Premi Ctrl+C per terminare.\n$url\n";
system('/usr/bin/open', $url) if ($ARGV[0] // '') ne '--no-browser';
my %mime = (html=>'text/html; charset=utf-8', js=>'text/javascript',
    mjs=>'text/javascript', css=>'text/css', json=>'application/json',
    wasm=>'application/wasm', svg=>'image/svg+xml', png=>'image/png', woff2=>'font/woff2');
my $policy = "default-src 'self' blob: data:; script-src 'self' 'wasm-unsafe-eval'; connect-src 'self'; worker-src 'self' blob:; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'";
$SIG{PIPE} = 'IGNORE';
sub serve {
    my ($socket, $request) = @_;
    my ($path) = $request =~ m{\AGET /([A-Za-z0-9_./-]*)(?:\?\S*)? HTTP/1\.[01]\r\n};
    my ($status, $type, $body) = ('403 Forbidden','text/plain','');
    if (defined $path && $request =~ /^Host:[ \t]*\Q$host\E\r$/im && $path !~ /\.\.|^\//) {
        $path ||= 'index.html';
        $status = '404 Not Found';
        my $file = "./$path";
        if (-f $file && !-l $file && open(my $input, '<:raw', $file)) {
            local $/;
            $body = <$input> // '';
            close $input;
            my ($ext) = $path =~ /\.(\w+)$/;
            $type = $mime{$ext // ''} // 'application/octet-stream';
            $status = '200 OK';
        }
    }
    print $socket "HTTP/1.1 $status\r\nContent-Type: $type\r\nContent-Length: ",length($body),
        "\r\nConnection: close\r\nCache-Control: no-store\r\nX-Content-Type-Options: nosniff\r\nContent-Security-Policy: $policy\r\n\r\n",$body;
}
# Keep browser preconnections from blocking parallel requests.
my $readers = IO::Select->new($listener);
my %pending;
while (1) {
    for my $socket ($readers->can_read(2)) {
        if ($socket == $listener) {
            my $client = $listener->accept or next;
            binmode $client;
            $readers->add($client);
            $pending{$client} = ['', time];
            next;
        }
        my $n = sysread($socket, my $chunk, 8192);
        if ($n) {
            my $buffer = ($pending{$socket}[0] .= $chunk);
            next if length($buffer) < 16384 && $buffer !~ /\r\n\r\n/;
            serve($socket, $buffer) if length($buffer) < 16384;
        }
        delete $pending{$socket};
        $readers->remove($socket);
        close $socket;
    }
    for my $socket ($readers->handles) {
        next if $socket == $listener || time - $pending{$socket}[1] < 15;
        delete $pending{$socket};
        $readers->remove($socket);
        close $socket;
    }
}
PERL
