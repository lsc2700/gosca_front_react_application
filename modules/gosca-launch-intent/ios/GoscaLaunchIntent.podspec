Pod::Spec.new do |s|
  s.name = 'GoscaLaunchIntent'
  s.version = '1.0.0'
  s.summary = 'Gosca app diagnostics'
  s.license = 'UNLICENSED'
  s.author = 'gosca'
  s.homepage = 'https://gosca.co.kr'
  s.platforms = { :ios => '15.1' }
  s.swift_version = '5.9'
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.frameworks = 'MetricKit'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
  s.source_files = '**/*.swift'
end
