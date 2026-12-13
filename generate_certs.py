#!/usr/bin/env python3
"""
generate_certs.py — Generate a local Root CA and server certificate for LAN Tab Sync.

Creates:
  - ca.pem       : Root CA certificate (import this into your trust store)
  - ca.key       : Root CA private key (keep secure!)
  - server.pem   : Server certificate signed by the Root CA
  - server.key   : Server private key

The server certificate includes SANs for 127.0.0.1, localhost, and a configurable
LAN IP (default 192.168.1.100, override with --ip).

Requires: pip install cryptography
"""

import argparse
import datetime
import ipaddress
import os
import sys
from cryptography import x509
from cryptography.x509.oid import NameOID
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa


def generate_key():
    """Generate an RSA private key (2048 bits)."""
    return rsa.generate_private_key(public_exponent=65537, key_size=2048)


def build_ca_cert(ca_key):
    """Build a self-signed Root CA certificate."""
    subject = issuer = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "LAN Tab Sync Root CA"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "LAN Tab Sync"),
    ])
    now = datetime.datetime.now(datetime.timezone.utc)
    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(issuer)
        .public_key(ca_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now)
        .not_valid_after(now + datetime.timedelta(days=3650))  # 10 years
        .add_extension(
            x509.BasicConstraints(ca=True, path_length=None),
            critical=True,
        )
        .add_extension(
            x509.KeyUsage(
                key_cert_sign=True,
                crl_sign=True,
                digital_signature=False,
                content_commitment=False,
                key_encipherment=False,
                data_encipherment=False,
                key_agreement=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .sign(ca_key, hashes.SHA256())
    )
    return cert


def build_server_cert(server_key, ca_key, ca_cert, san_ip):
    """Build a server certificate signed by the Root CA."""
    subject = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "lan-tab-sync"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "LAN Tab Sync"),
    ])
    now = datetime.datetime.now(datetime.timezone.utc)

    # Build Subject Alternative Names
    san_list = [
        x509.DNSName("localhost"),
        x509.IPAddress(ipaddress.IPv4Address("127.0.0.1")),
        x509.IPAddress(ipaddress.IPv4Address(san_ip)),
    ]
    # Also add the IP as a DNS name for convenience
    san_list.append(x509.DNSName(san_ip))

    cert = (
        x509.CertificateBuilder()
        .subject_name(subject)
        .issuer_name(ca_cert.subject)
        .public_key(server_key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(now)
        .not_valid_after(now + datetime.timedelta(days=825))  # ~2.25 years (typical leaf cert)
        .add_extension(
            x509.SubjectAlternativeName(san_list),
            critical=False,
        )
        .add_extension(
            x509.BasicConstraints(ca=False, path_length=None),
            critical=True,
        )
        .add_extension(
            x509.KeyUsage(
                key_cert_sign=False,
                crl_sign=False,
                digital_signature=True,
                content_commitment=False,
                key_encipherment=True,
                data_encipherment=False,
                key_agreement=False,
                encipher_only=False,
                decipher_only=False,
            ),
            critical=True,
        )
        .add_extension(
            x509.ExtendedKeyUsage([x509.oid.ExtendedKeyUsageOID.SERVER_AUTH]),
            critical=False,
        )
        .sign(ca_key, hashes.SHA256())
    )
    return cert


def write_pem(path, data):
    """Write PEM-encoded data to a file with restricted permissions (key files)."""
    with open(path, "wb") as f:
        f.write(data)
    # Restrict permissions for private keys
    if path.endswith(".key"):
        os.chmod(path, 0o600)


def main():
    parser = argparse.ArgumentParser(
        description="Generate Root CA and server certificate for LAN Tab Sync"
    )
    parser.add_argument(
        "--ip",
        default="192.168.1.100",
        help="LAN IP address to include in server certificate SAN (default: 192.168.1.100)",
    )
    parser.add_argument(
        "--out-dir",
        default=".",
        help="Output directory for generated files (default: current directory)",
    )
    args = parser.parse_args()

    # Validate IP
    try:
        ipaddress.IPv4Address(args.ip)
    except ValueError:
        print(f"ERROR: '{args.ip}' is not a valid IPv4 address")
        sys.exit(1)

    out_dir = os.path.abspath(args.out_dir)
    os.makedirs(out_dir, exist_ok=True)

    print(f"Generating certificates in {out_dir}")
    print(f"  SAN IP: {args.ip}")
    print()

    # Generate keys
    print("Generating Root CA private key...")
    ca_key = generate_key()

    print("Generating server private key...")
    server_key = generate_key()

    # Build certificates
    print("Building Root CA certificate...")
    ca_cert = build_ca_cert(ca_key)

    print("Building server certificate signed by Root CA...")
    server_cert = build_server_cert(server_key, ca_key, ca_cert, args.ip)

    # Write files
    ca_pem_path = os.path.join(out_dir, "ca.pem")
    ca_key_path = os.path.join(out_dir, "ca.key")
    server_pem_path = os.path.join(out_dir, "server.pem")
    server_key_path = os.path.join(out_dir, "server.key")

    print(f"Writing {ca_pem_path}...")
    write_pem(ca_pem_path, ca_cert.public_bytes(serialization.Encoding.PEM))

    print(f"Writing {ca_key_path}...")
    write_pem(ca_key_path, ca_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ))

    print(f"Writing {server_pem_path}...")
    write_pem(server_pem_path, server_cert.public_bytes(serialization.Encoding.PEM))

    print(f"Writing {server_key_path}...")
    write_pem(server_key_path, server_key.private_bytes(
        encoding=serialization.Encoding.PEM,
        format=serialization.PrivateFormat.PKCS8,
        encryption_algorithm=serialization.NoEncryption(),
    ))

    print()
    print("=" * 60)
    print("Done! Files created:")
    print(f"  {ca_pem_path}       (Root CA certificate — import this)")
    print(f"  {ca_key_path}       (Root CA private key — keep secure!)")
    print(f"  {server_pem_path}   (Server certificate)")
    print(f"  {server_key_path}   (Server private key)")
    print("=" * 60)
    print()
    print("--- HOW TO TRUST THE ROOT CA (ca.pem) ---")
    print()
    print("1) FIREFOX (manual import — Firefox uses its own trust store):")
    print("   • Open Settings → Privacy & Security → Certificates → View Certificates")
    print("   • Click 'Authorities' tab → 'Import...'")
    print(f"   • Select {ca_pem_path}")
    print("   • Check 'Trust this CA to identify websites' → OK")
    print()
    print("2) WINDOWS (system trust store — requires Admin):")
    print("   • Open 'mmc.exe' (Win+R → mmc)")
    print("   • File → Add/Remove Snap-in → Certificates → Add → Computer Account → Local Computer")
    print("   • Navigate to 'Trusted Root Certification Authorities → Certificates'")
    print("   • Right-click → All Tasks → Import → Select ca.pem → Next → Finish")
    print("   • Or (PowerShell as Admin):")
    print(f"       Import-Certificate -FilePath '{ca_pem_path}' -CertStoreLocation Cert:\\LocalMachine\\Root")
    print()
    print("3) macOS (system trust store — requires Admin):")
    print("   • Double-click ca.pem → Keychain Access opens")
    print("   • Choose 'System' keychain → Add")
    print("   • Find 'LAN Tab Sync Root CA' in System keychain")
    print("   • Double-click → Trust → 'When using this certificate: Always Trust'")
    print("   • Or (Terminal):")
    print(f"       sudo security add-trusted-cert -d -r trustRoot -k /Library/Keychains/System.keychain '{ca_pem_path}'")
    print()
    print("4) LINUX (system trust store — varies by distro):")
    print("   • Debian/Ubuntu:")
    print(f"       sudo cp {ca_pem_path} /usr/local/share/ca-certificates/lan-tab-sync.crt")
    print("       sudo update-ca-certificates")
    print("   • Fedora/RHEL:")
    print(f"       sudo cp {ca_pem_path} /etc/pki/ca-trust/source/anchors/lan-tab-sync.crt")
    print("       sudo update-ca-trust")
    print("   • Arch:")
    print(f"       sudo trust anchor --store {ca_pem_path}")
    print()
    print("--- RUN THE SERVER WITH HTTPS ---")
    print(f"  python3 server/server.py --ssl-cert {server_pem_path} --ssl-key {server_key_path}")
    print()
    print("  The HTTPS server will run on port+1 (e.g., 8766 if HTTP is on 8765)")
    print("  Use https://<your-lan-ip>:8766 in the extension")


if __name__ == "__main__":
    main()
